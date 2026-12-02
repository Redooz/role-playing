import { hashValue } from '@rp/shared'
import { PROMPT_STYLES } from '@rp/persona-kit'
import { z } from 'zod'
import { langSchema, localeTagSchema, splitSchema } from '../tasks/schema.js'

/**
 * Pre-registered run manifest (M0 D3, Architecture Plan v5 §4.1).
 *
 * The manifest is written and validated **before** execution. It is the eval
 * contract in code: tasks, seeds, grader, rubric, limits, target metric,
 * guardrails and minimum detectable effect all have to be stated up front. The
 * runner refuses to execute anything without a complete manifest (gate G2), and
 * the manifest hash is recorded with the run so a result can be traced back to
 * the exact registration that produced it.
 *
 * Everything is explicit: there are no schema defaults that could silently fill
 * in a missing field, and unknown keys are rejected (`strictObject`) so a typo
 * in `guardrails` cannot turn a gate into a no-op.
 */

export const MANIFEST_SCHEMA_VERSION = '3.0.0'

/** A metric axis name. Axes are reported individually; there is no composite score. */
export const metricNameSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_.-]*$/,
    'must start with a lowercase letter and contain only lowercase letters, digits, ".", "_" or "-"',
  )

/** Which way the axis improves. `increase` means a bigger value is better. */
export const metricDirectionSchema = z.enum(['increase', 'decrease'])

export type MetricDirection = z.infer<typeof metricDirectionSchema>

/**
 * The hard invariants the evaluation harness evaluates. A manifest registers which ones it
 * requires; unknown ids are a validation error rather than a silent skip.
 */
export const INVARIANT_IDS = [
  'transcript.schema_valid',
  'transcript.guard_clean',
  'transcript.seq_monotonic',
  'transcript.content_class',
  'response.plain_text',
  'opening.no_cross_scenario_leak',
  'director.no_hot_path_blocking',
  'greeting.bucket_a_isolated',
] as const

export const invariantIdSchema = z.enum(INVARIANT_IDS)

export type InvariantId = z.infer<typeof invariantIdSchema>

export const invariantResultSchema = z.strictObject({
  id: invariantIdSchema,
  ok: z.boolean(),
  detail: z.string().min(1).optional(),
})

export type InvariantResult = z.infer<typeof invariantResultSchema>

const pathSafeIdSchema = z
  .string()
  .min(1)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
    'must start with a letter or digit and contain only letters, digits, ".", "_" or "-"',
  )

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'must be a lowercase SHA-256 hex digest')

/**
 * Why a suite runs. A capability eval asks what the agent can do well and must
 * show a real improvement on its target. A regression eval asks whether the
 * agent still handles everything it used to and only requires its primary axis
 * to hold at the baseline. A diagnostic eval measures an unbaselined first
 * implementation against hard invariants without fake baseline zeros.
 */
export const EVAL_PURPOSES = ['capability', 'regression', 'diagnostic'] as const

export const evalPurposeSchema = z.enum(EVAL_PURPOSES)

export type EvalPurpose = z.infer<typeof evalPurposeSchema>

export const runIdentitySchema = z.strictObject({
  /** Stable run id; also the results directory name. */
  runId: pathSafeIdSchema,
  /** Suite name, e.g. `m0-canned-replay`. */
  suite: pathSafeIdSchema,
  purpose: evalPurposeSchema,
  description: z.string().min(1).optional(),
})

export type RunIdentity = z.infer<typeof runIdentitySchema>

export const taskSelectionSchema = z
  .strictObject({
    /** Dataset directory under `evals/tasks/`. */
    dataset: pathSafeIdSchema,
    version: pathSafeIdSchema,
    /** Every requested language must have at least one selected task. */
    languages: z.array(langSchema).min(1),
    /**
     * Optional locale filter. Omitted selects only the base `en`/`fr` variants,
     * so a base run cannot accidentally include the locale matrix. A locale
     * probe names `en-GB`/`fr-CA` explicitly.
     */
    locales: z.array(localeTagSchema).min(1).optional(),
    /** Optional split filter. Omitted means both calibration and holdout. */
    splits: z.array(splitSchema).min(1).optional(),
    /** Optional exact id filter, useful for a focused replay. */
    ids: z.array(z.string().min(1)).min(1).optional(),
  })
  .superRefine((selection, ctx) => {
    if (new Set(selection.languages).size !== selection.languages.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['languages'],
        message: 'languages must not repeat',
      })
    }

    if (
      selection.splits !== undefined &&
      new Set(selection.splits).size !== selection.splits.length
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['splits'],
        message: 'splits must not repeat',
      })
    }

    if (selection.locales !== undefined) {
      if (new Set(selection.locales).size !== selection.locales.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['locales'],
          message: 'locales must not repeat',
        })
      }
      for (const locale of selection.locales) {
        const base = locale.split('-')[0]
        if (!(selection.languages as readonly string[]).includes(base ?? '')) {
          ctx.addIssue({
            code: 'custom',
            path: ['locales'],
            message: `locale "${locale}" does not belong to a selected language`,
          })
        }
      }
    }

    if (selection.ids !== undefined && new Set(selection.ids).size !== selection.ids.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['ids'],
        message: 'ids must not repeat',
      })
    }
  })

export type TaskSelection = z.infer<typeof taskSelectionSchema>

export const seedRegistrationSchema = z.strictObject({
  /**
   * Seed for the one documented PRNG in the project (mulberry32, `@rp/shared`).
   * Recorded in every result and version stamp.
   */
  master: z.int().nonnegative(),
  algorithm: z.literal('mulberry32'),
})

export type SeedRegistration = z.infer<typeof seedRegistrationSchema>

/**
 * How a grader reaches its judgment. The three eval types are not
 * interchangeable: a code grader is reproducible, a System One model grader is
 * calibrated but probabilistic, and a human grader is the reference the other
 * two are checked against.
 */
export const GRADER_KINDS = ['code', 'system-one-model', 'human'] as const

export const graderKindSchema = z.enum(GRADER_KINDS)

export type GraderKind = z.infer<typeof graderKindSchema>

export const graderRegistrationSchema = z
  .strictObject({
    /** Grader id, e.g. `deterministic-invariants` or `jev`. */
    id: z.string().min(1),
    kind: graderKindSchema,
    /**
     * Semantic grader version. For Jev this is the pinned model version
     * (`typesafe/jev-1.14` at M0); the harness never substitutes another one.
     */
    version: z.string().min(1),
    /** Pinned model, required only when the grader is a System One model. */
    model: z.string().min(1).optional(),
  })
  .superRefine((grader, ctx) => {
    if (grader.kind === 'system-one-model' && grader.model === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['model'],
        message: 'a system-one-model grader must name its pinned model',
      })
    }

    if (grader.kind !== 'system-one-model' && grader.model !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['model'],
        message: 'only a system-one-model grader may name a model',
      })
    }
  })

export type GraderRegistration = z.infer<typeof graderRegistrationSchema>

export const rubricRegistrationSchema = z.strictObject({
  version: z.string().min(1),
  /** Optional ids of the frozen rubric files under `evals/rubrics/`. */
  ids: z.array(z.string().min(1)).min(1).optional(),
})

export type RubricRegistration = z.infer<typeof rubricRegistrationSchema>

export const limitRegistrationSchema = z.strictObject({
  /**
   * Registered round count. One round runs every selected task once, so
   * `rounds × tasks` trials are attempted. Never retried beyond it (§4.1.5).
   */
  rounds: z.int().positive().max(100),
  /** Registered failure-rate ceiling, in [0, 1]. Exceeding it is inconclusive. */
  maxFailureRate: z.number().finite().min(0).max(1),
})

export type LimitRegistration = z.infer<typeof limitRegistrationSchema>

export const targetRegistrationSchema = z.strictObject({
  metric: metricNameSchema,
  direction: metricDirectionSchema,
  /** Smallest improvement that is treated as signal rather than noise. */
  minimumDetectableEffect: z.number().finite().nonnegative(),
})

export type TargetRegistration = z.infer<typeof targetRegistrationSchema>

export const guardrailRegistrationSchema = z.strictObject({
  metric: metricNameSchema,
  direction: metricDirectionSchema,
  /** Largest tolerated regression. Zero means any regression fails. */
  tolerance: z.number().finite().nonnegative(),
})

export type GuardrailRegistration = z.infer<typeof guardrailRegistrationSchema>

/**
 * Optional pre-registered reference readings. They are copied from an accepted
 * baseline artifact and hashed into this manifest, so the comparison target
 * cannot move after the run starts.
 */
export const baselineReferenceSchema = z
  .strictObject({
    runId: pathSafeIdSchema,
    manifestHash: sha256Schema.optional(),
    metrics: z.record(metricNameSchema, z.number().finite()),
  })
  .superRefine((baseline, ctx) => {
    if (Object.keys(baseline.metrics).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['metrics'],
        message: 'baseline metrics must name at least one axis',
      })
    }
  })

export type BaselineReference = z.infer<typeof baselineReferenceSchema>

export const providerRegistrationSchema = z
  .strictObject({
    /** Canned replay is the only provider wired at M0. */
    mode: z.enum(['canned', 'live']),
    /** Human-readable label written into transcripts/results; never a secret. */
    label: z.string().min(1),
    /** Explicit opt-in required before a live provider may run. */
    allowLive: z.boolean(),
    /**
     * Minimum wall-clock gap between live model calls. Provider rate limits are
     * real; pacing is recorded in the manifest rather than hidden in the client.
     */
    paceMs: z.int().nonnegative().optional(),
  })
  .superRefine((provider, ctx) => {
    if (provider.mode === 'live' && !provider.allowLive) {
      ctx.addIssue({
        code: 'custom',
        path: ['allowLive'],
        message: 'live provider requires allowLive: true (explicit manifest opt-in)',
      })
    }
  })

export type ProviderRegistration = z.infer<typeof providerRegistrationSchema>

/**
 * Prompt registration (M2 D3a/D6).
 *
 * The pinned date is data, not the wall clock: the rendered prompt and its hash
 * must be reproducible after the run. `version` lets a manifest assert the
 * template version it was written against; a mismatch is a configuration error.
 */
export const promptRegistrationSchema = z.strictObject({
  version: z.string().min(1).optional(),
  /** `persona` is the M2 candidate; `generic` measures the M1-style baseline. */
  mode: z.enum(['persona', 'generic']).optional(),
  /**
   * Prompt family. `harmony` is the pinned Groq style; `gemma` is the Gemma
   * probe pack. The manifest's `version` must match this style.
   */
  style: z.enum(PROMPT_STYLES).optional(),
  currentDate: z.iso.date(),
  parameters: z
    .strictObject({
      temperature: z.number().finite().min(0).max(2).optional(),
      topP: z.number().finite().min(0).max(1).optional(),
      maxCompletionTokens: z.int().positive().optional(),
      reasoningEffort: z.enum(['none', 'low', 'medium', 'high']).optional(),
      includeReasoning: z.boolean().optional(),
    })
    .optional(),
})

export type PromptRegistration = z.infer<typeof promptRegistrationSchema>

/**
 * M3b multi-persona policy registration.
 *
 * The baseline arm and the live control arm are different manifests over the
 * same tasks and holdout. The policy is registered before execution, never
 * selected after seeing a result.
 */
export const multiPersonaRegistrationSchema = z.strictObject({
  policy: z.enum(['det-persona', 'fixed-rotation']),
})

export type MultiPersonaRegistration = z.infer<typeof multiPersonaRegistrationSchema>

/**
 * Optional V1 async phase Director wiring registered before execution.
 *
 * Kept optional so legacy M0–M3 manifests remain unchanged.
 */
export const directorRegistrationSchema = z.strictObject({
  mode: z.enum(['livekit', 'canned']),
  model: z.string().min(1),
  deadlineMs: z.int().positive().max(30_000).optional(),
  responseFormat: z.enum(['json_schema', 'json_object']).optional(),
})

export type DirectorRegistration = z.infer<typeof directorRegistrationSchema>

/**
 * Optional simulated learner configuration registered before execution (V1 D4+).
 *
 * Recorded in the manifest so the simulated learner model and pacing are
 * pre-registered and hashed into `manifestHash`.
 */
export const simulatedUserRegistrationSchema = z.strictObject({
  model: z.string().min(1),
  paceMs: z.int().nonnegative().optional(),
})

export type SimulatedUserRegistration = z.infer<typeof simulatedUserRegistrationSchema>

export const runManifestSchema = z
  .strictObject({
    schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION),
    run: runIdentitySchema,
    tasks: taskSelectionSchema,
    seeds: seedRegistrationSchema,
    grader: graderRegistrationSchema,
    rubric: rubricRegistrationSchema,
    limits: limitRegistrationSchema,
    target: targetRegistrationSchema,
    guardrails: z.array(guardrailRegistrationSchema).min(1),
    invariants: z.array(invariantIdSchema).min(1),
    provider: providerRegistrationSchema,
    /** Required for session tasks, optional for replay-only suites. */
    prompt: promptRegistrationSchema.optional(),
    /** Required when a session task lists more than one persona. */
    multiPersona: multiPersonaRegistrationSchema.optional(),
    /** Optional V1 async phase Director configuration for 1-on-1 sessions. */
    director: directorRegistrationSchema.optional(),
    /** Optional simulated learner model and pacing for multi-turn live evals. */
    simulatedUser: simulatedUserRegistrationSchema.optional(),
    baseline: baselineReferenceSchema.optional(),
  })
  .superRefine((manifest, ctx) => {
    const guardrailMetrics = manifest.guardrails.map((guardrail) => guardrail.metric)
    if (new Set(guardrailMetrics).size !== guardrailMetrics.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['guardrails'],
        message: 'guardrail metrics must be unique; each axis is reported once',
      })
    }

    if (guardrailMetrics.includes(manifest.target.metric)) {
      ctx.addIssue({
        code: 'custom',
        path: ['target', 'metric'],
        message: `target metric "${manifest.target.metric}" is also registered as a guardrail`,
      })
    }

    if (new Set(manifest.invariants).size !== manifest.invariants.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['invariants'],
        message: 'invariants must not repeat',
      })
    }

    if (manifest.run.purpose === 'regression' && manifest.target.minimumDetectableEffect !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['target', 'minimumDetectableEffect'],
        message:
          'a regression eval holds its primary axis at the baseline; set minimumDetectableEffect to 0',
      })
    }

    if (manifest.run.purpose === 'capability' && manifest.target.minimumDetectableEffect <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['target', 'minimumDetectableEffect'],
        message:
          'a capability eval must show a real improvement; set minimumDetectableEffect above 0',
      })
    }

    if (manifest.run.purpose === 'diagnostic' && manifest.target.minimumDetectableEffect !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['target', 'minimumDetectableEffect'],
        message: 'a diagnostic eval has no baseline gate; set minimumDetectableEffect to 0',
      })
    }

    if (manifest.run.purpose === 'diagnostic' && manifest.baseline !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['baseline'],
        message: 'a diagnostic eval measures an unbaselined first run; omit baseline',
      })
    }

    if (manifest.director?.mode === 'livekit' && !manifest.provider.allowLive) {
      ctx.addIssue({
        code: 'custom',
        path: ['director', 'mode'],
        message: 'livekit director requires provider.allowLive: true (explicit manifest opt-in)',
      })
    }
  })

export type RunManifest = z.infer<typeof runManifestSchema>

/** One explicit, field-named manifest problem (gate G2). */
export interface ManifestIssue {
  /** Dotted field path, or `<root>`. */
  readonly path: string
  /** Human-readable explanation that names the field. */
  readonly message: string
}

export class ManifestValidationError extends Error {
  readonly issues: readonly ManifestIssue[]

  constructor(issues: readonly ManifestIssue[]) {
    super(`invalid run manifest: ${issues.map((issue) => issue.message).join('; ')}`)
    this.name = 'ManifestValidationError'
    this.issues = issues
  }
}

interface RawIssue {
  readonly code?: string
  readonly path?: readonly PropertyKey[]
  readonly message: string
  readonly keys?: readonly string[]
}

/** Stable manifest hash: canonical JSON → SHA-256. */
export function manifestHash(manifest: RunManifest): string {
  return hashValue(manifest)
}

/** Parse a manifest, throwing {@link ManifestValidationError} with every issue. */
export function parseManifest(input: unknown): RunManifest {
  const parsed = runManifestSchema.safeParse(input)
  if (!parsed.success) throw new ManifestValidationError(toManifestIssues(parsed.error.issues))
  return parsed.data
}

export type ManifestValidationResult =
  | { readonly ok: true; readonly manifest: RunManifest; readonly manifestHash: string }
  | { readonly ok: false; readonly issues: readonly ManifestIssue[] }

/** Non-throwing validation used by the CLI so it can print every problem at once. */
export function validateManifest(input: unknown): ManifestValidationResult {
  const parsed = runManifestSchema.safeParse(input)
  if (!parsed.success) return { ok: false, issues: toManifestIssues(parsed.error.issues) }
  return { ok: true, manifest: parsed.data, manifestHash: manifestHash(parsed.data) }
}

/** Format one issue for stderr, one line per problem. */
export function formatManifestIssue(issue: ManifestIssue): string {
  return issue.message
}

function toManifestIssues(issues: readonly RawIssue[]): ManifestIssue[] {
  return issues.map((issue) => {
    const path = renderPath(issue.path ?? [])
    const detail = describeIssue(issue)
    return {
      path: path === '' ? '<root>' : path,
      message: path === '' ? detail : `${path}: ${detail}`,
    }
  })
}

function describeIssue(issue: RawIssue): string {
  if (isMissingField(issue)) return 'missing required field'
  if (issue.code === 'unrecognized_keys' && issue.keys !== undefined && issue.keys.length > 0) {
    return `unrecognized field(s): ${issue.keys.join(', ')}`
  }
  return issue.message
}

function isMissingField(issue: RawIssue): boolean {
  const path = issue.path ?? []
  return path.length > 0 && /received undefined/i.test(issue.message)
}

function renderPath(path: readonly PropertyKey[]): string {
  let rendered = ''
  for (const segment of path) {
    if (typeof segment === 'number') {
      rendered += `[${segment}]`
    } else if (rendered === '') {
      rendered = String(segment)
    } else {
      rendered += `.${String(segment)}`
    }
  }
  return rendered
}

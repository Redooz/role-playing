import { hashValue } from '@rp/shared'
import { PROMPT_STYLES } from '@rp/persona-kit'
import { z } from 'zod'
import { langSchema, localeTagSchema, splitSchema } from '../tasks/schema.js'

export const MANIFEST_SCHEMA_VERSION = '3.0.0'

export const metricNameSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_.-]*$/,
    'must start with a lowercase letter and contain only lowercase letters, digits, ".", "_" or "-"',
  )

export const metricDirectionSchema = z.enum(['increase', 'decrease'])

export type MetricDirection = z.infer<typeof metricDirectionSchema>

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

export const EVAL_PURPOSES = ['capability', 'regression', 'diagnostic'] as const

export const evalPurposeSchema = z.enum(EVAL_PURPOSES)

export type EvalPurpose = z.infer<typeof evalPurposeSchema>

export const runIdentitySchema = z.strictObject({
  runId: pathSafeIdSchema,
  suite: pathSafeIdSchema,
  purpose: evalPurposeSchema,
  description: z.string().min(1).optional(),
})

export type RunIdentity = z.infer<typeof runIdentitySchema>

export const taskSelectionSchema = z
  .strictObject({
    dataset: pathSafeIdSchema,
    version: pathSafeIdSchema,
    languages: z.array(langSchema).min(1),
    locales: z.array(localeTagSchema).min(1).optional(),
    splits: z.array(splitSchema).min(1).optional(),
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
  master: z.int().nonnegative(),
  algorithm: z.literal('mulberry32'),
})

export type SeedRegistration = z.infer<typeof seedRegistrationSchema>

export const GRADER_KINDS = ['code', 'system-one-model', 'human'] as const

export const graderKindSchema = z.enum(GRADER_KINDS)

export type GraderKind = z.infer<typeof graderKindSchema>

export const graderRegistrationSchema = z
  .strictObject({
    id: z.string().min(1),
    kind: graderKindSchema,
    version: z.string().min(1),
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
  ids: z.array(z.string().min(1)).min(1).optional(),
})

export type RubricRegistration = z.infer<typeof rubricRegistrationSchema>

export const limitRegistrationSchema = z.strictObject({
  rounds: z.int().positive().max(100),
  maxFailureRate: z.number().finite().min(0).max(1),
})

export type LimitRegistration = z.infer<typeof limitRegistrationSchema>

export const targetRegistrationSchema = z.strictObject({
  metric: metricNameSchema,
  direction: metricDirectionSchema,
  minimumDetectableEffect: z.number().finite().nonnegative(),
})

export type TargetRegistration = z.infer<typeof targetRegistrationSchema>

export const guardrailRegistrationSchema = z.strictObject({
  metric: metricNameSchema,
  direction: metricDirectionSchema,
  tolerance: z.number().finite().nonnegative(),
})

export type GuardrailRegistration = z.infer<typeof guardrailRegistrationSchema>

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
    mode: z.enum(['canned', 'live']),
    label: z.string().min(1),
    allowLive: z.boolean(),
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

export const promptRegistrationSchema = z.strictObject({
  version: z.string().min(1).optional(),
  mode: z.enum(['persona', 'generic']).optional(),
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

export const multiPersonaRegistrationSchema = z.strictObject({
  policy: z.enum(['det-persona', 'fixed-rotation']),
})

export type MultiPersonaRegistration = z.infer<typeof multiPersonaRegistrationSchema>

export const directorRegistrationSchema = z.strictObject({
  mode: z.enum(['livekit', 'canned']),
  model: z.string().min(1),
  deadlineMs: z.int().positive().max(30_000).optional(),
  responseFormat: z.enum(['json_schema', 'json_object']).optional(),
})

export type DirectorRegistration = z.infer<typeof directorRegistrationSchema>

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
    prompt: promptRegistrationSchema.optional(),
    multiPersona: multiPersonaRegistrationSchema.optional(),
    director: directorRegistrationSchema.optional(),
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

export interface ManifestIssue {
  readonly path: string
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

export function manifestHash(manifest: RunManifest): string {
  return hashValue(manifest)
}

export function parseManifest(input: unknown): RunManifest {
  const parsed = runManifestSchema.safeParse(input)
  if (!parsed.success) throw new ManifestValidationError(toManifestIssues(parsed.error.issues))
  return parsed.data
}

export type ManifestValidationResult =
  | { readonly ok: true; readonly manifest: RunManifest; readonly manifestHash: string }
  | { readonly ok: false; readonly issues: readonly ManifestIssue[] }

export function validateManifest(input: unknown): ManifestValidationResult {
  const parsed = runManifestSchema.safeParse(input)
  if (!parsed.success) return { ok: false, issues: toManifestIssues(parsed.error.issues) }
  return { ok: true, manifest: parsed.data, manifestHash: manifestHash(parsed.data) }
}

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

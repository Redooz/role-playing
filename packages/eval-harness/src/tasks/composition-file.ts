import { z } from 'zod'
import { LANGS, SPLITS, type Lang, type Split } from './schema.js'
import { renderFieldPath } from './violations.js'

/**
 * The composition file contract (M3c P2, extended in V1 D4 for simulated profiles):
 * schema, reserved path and parser.
 *
 * `evals/tasks/<dataset>/<version>/composition.json` declares how many labels of
 * each class (or tasks per simulated learner profile) a version contains. The
 * counts are a pre-registered contract, so a one-sided version cannot be
 * declared and a version cannot silently lose a class or profile.
 *
 * This module owns only the file: what it must contain, where it may live, and
 * how to read it. Counting lives in `composition-units.ts`, the rules in
 * `composition-rules.ts`, and the whole-tree coordinator in `composition.ts`.
 */

/** One unit is a routing label, a `speakerLabels` entry, or a simulated-learner profile. */
export const compositionUnitSchema = z.enum([
  'routing_outcome',
  'speaker_label',
  'simulated_profile',
])
export type CompositionUnitKind = z.infer<typeof compositionUnitSchema>

/** Pre-registered class counts. `mixed` is counted and never folded into a class rate. */
export const compositionClassesSchema = z.strictObject({
  speak: z.int().nonnegative(),
  silence: z.int().nonnegative(),
  mixed: z.int().nonnegative(),
})

export const compositionSliceSchema = z.strictObject({
  classes: compositionClassesSchema,
  minFamilies: z.int().nonnegative(),
  maxPerFamily: z.int().nonnegative(),
  minDistractors: z.int().nonnegative(),
})

export type CompositionClasses = z.infer<typeof compositionClassesSchema>
export type CompositionSlice = z.infer<typeof compositionSliceSchema>

export const simulatedProfileCountsSchema = z.strictObject({
  'cooperative-b2': z.int().nonnegative(),
  'vague-hesitant-b2': z.int().nonnegative(),
})

export const simulatedProfileSliceSchema = z.strictObject({
  profiles: simulatedProfileCountsSchema,
})

export type SimulatedProfileCounts = z.infer<typeof simulatedProfileCountsSchema>
export type SimulatedProfileSlice = z.infer<typeof simulatedProfileSliceSchema>

const anyCompositionSliceSchema = z.union([compositionSliceSchema, simulatedProfileSliceSchema])

const anyCompositionLanguagesSchema = z.strictObject({
  en: anyCompositionSliceSchema.optional(),
  fr: anyCompositionSliceSchema.optional(),
})

const anyCompositionSplitsSchema = z.strictObject({
  calibration: anyCompositionLanguagesSchema.optional(),
  holdout: anyCompositionLanguagesSchema.optional(),
})

export const compositionFileSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    dataset: z.string().min(1),
    version: z.string().min(1),
    unit: compositionUnitSchema,
    splits: anyCompositionSplitsSchema,
  })
  .superRefine((file, ctx) => {
    for (const split of SPLITS) {
      const languages = file.splits[split]
      if (languages === undefined) continue
      for (const lang of LANGS) {
        const slice = languages[lang]
        if (slice === undefined) continue
        if (file.unit === 'simulated_profile') {
          if (!('profiles' in slice)) {
            ctx.addIssue({
              code: 'custom',
              path: ['splits', split, lang],
              message: 'simulated_profile slices must declare profiles',
            })
          }
        } else if (!('classes' in slice)) {
          ctx.addIssue({
            code: 'custom',
            path: ['splits', split, lang],
            message: `${file.unit} slices must declare classes`,
          })
        }
      }
    }
  })

export interface ClassCompositionFile {
  readonly schemaVersion: 1
  readonly dataset: string
  readonly version: string
  readonly unit: 'routing_outcome' | 'speaker_label'
  readonly splits: Partial<Record<Split, Partial<Record<Lang, CompositionSlice>>>>
}

export interface SimulatedCompositionFile {
  readonly schemaVersion: 1
  readonly dataset: string
  readonly version: string
  readonly unit: 'simulated_profile'
  readonly splits: Partial<Record<Split, Partial<Record<Lang, SimulatedProfileSlice>>>>
}

export type CompositionFile = ClassCompositionFile | SimulatedCompositionFile

export const COMPOSITION_FILE_NAME = 'composition.json'

/** The one reserved path for a version's composition. */
export function compositionPath(dataset: string, version: string): string {
  return `evals/tasks/${dataset}/${version}/${COMPOSITION_FILE_NAME}`
}

export interface CompositionLocation {
  readonly dataset: string
  readonly version: string
  readonly scope: string
}

/**
 * Parse `tasks/<dataset>/<version>/composition.json` exactly. Any other
 * `composition.json` location returns `undefined` so the walker can keep
 * reporting `INVALID_LAYOUT` for it.
 */
export function parseCompositionPath(pathInEvals: string): CompositionLocation | undefined {
  const [kind, dataset, version, file, ...rest] = pathInEvals.split('/')
  if (kind !== 'tasks' || file !== COMPOSITION_FILE_NAME || rest.length > 0) return undefined
  if (!dataset || !version) return undefined
  return { dataset, version, scope: `${dataset}/${version}` }
}

/** The scope key a task or a file belongs to. */
export function compositionScope(dataset: string, version: string): string {
  return `${dataset}/${version}`
}

export type CompositionParseResult =
  | { readonly ok: true; readonly composition: CompositionFile }
  | { readonly ok: false; readonly issues: readonly string[] }

/** Parse one composition value. A failure returns the issues, never a throw. */
export function parseComposition(value: unknown): CompositionParseResult {
  const parsed = compositionFileSchema.safeParse(value)
  if (parsed.success) return { ok: true, composition: parsed.data as CompositionFile }
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => `${renderFieldPath(issue.path)}: ${issue.message}`),
  }
}

/** One composition file the walker found. */
export interface CompositionFileRecord {
  /** Path relative to the repository root, always with `/` separators. */
  readonly path: string
  /** The dataset directory the file sits under. */
  readonly dataset: string
  /** The version directory the file sits under. */
  readonly version: string
  /**
   * Parsed JSON. `undefined` means the file could not be parsed and the walker
   * already reported it, so the pair counts as declared but is not re-checked.
   */
  readonly value?: unknown
}

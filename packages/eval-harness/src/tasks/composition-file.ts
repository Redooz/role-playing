import { z } from 'zod'
import { LANGS, SPLITS, type Lang, type Split } from './schema.js'
import { renderFieldPath } from './violations.js'

export const compositionUnitSchema = z.enum([
  'routing_outcome',
  'speaker_label',
  'simulated_profile',
])
export type CompositionUnitKind = z.infer<typeof compositionUnitSchema>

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

export function compositionPath(dataset: string, version: string): string {
  return `evals/tasks/${dataset}/${version}/${COMPOSITION_FILE_NAME}`
}

export interface CompositionLocation {
  readonly dataset: string
  readonly version: string
  readonly scope: string
}

export function parseCompositionPath(pathInEvals: string): CompositionLocation | undefined {
  const [kind, dataset, version, file, ...rest] = pathInEvals.split('/')
  if (kind !== 'tasks' || file !== COMPOSITION_FILE_NAME || rest.length > 0) return undefined
  if (!dataset || !version) return undefined
  return { dataset, version, scope: `${dataset}/${version}` }
}

export function compositionScope(dataset: string, version: string): string {
  return `${dataset}/${version}`
}

export type CompositionParseResult =
  | { readonly ok: true; readonly composition: CompositionFile }
  | { readonly ok: false; readonly issues: readonly string[] }

export function parseComposition(value: unknown): CompositionParseResult {
  const parsed = compositionFileSchema.safeParse(value)
  if (parsed.success) return { ok: true, composition: parsed.data as CompositionFile }
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => `${renderFieldPath(issue.path)}: ${issue.message}`),
  }
}

export interface CompositionFileRecord {
  readonly path: string
  readonly dataset: string
  readonly version: string
  readonly value?: unknown
}

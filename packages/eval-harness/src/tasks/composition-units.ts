import type {
  ClassCompositionFile,
  CompositionFile,
  CompositionSlice,
  SimulatedCompositionFile,
  SimulatedProfileSlice,
} from './composition-file.js'
import { labelClass, type LabelClass } from './label-class.js'
import { LANGS, SPLITS, type Lang, type SimulatedUserProfile, type Split } from './schema.js'

export interface CompositionLabelFields {
  readonly acceptablePersonaIds: readonly string[]
  readonly allowUserYield: boolean
  readonly family?: string | undefined
  readonly distractor?: boolean | undefined
}

export interface CompositionTaskRecord {
  readonly dataset: string
  readonly version: string
  readonly lang: Lang
  readonly locale: string
  readonly split: Split
  readonly id: string
  readonly path: string
  readonly simulatedProfile?: SimulatedUserProfile | undefined
}

export interface CompositionLabelRecord {
  readonly lang: Lang
  readonly version: string
  readonly locale: string
  readonly split: Split
  readonly taskId?: string | undefined
  readonly routingOutcome?: CompositionLabelFields | undefined
  readonly speakerLabels?: readonly CompositionLabelFields[] | undefined
  readonly path?: string | undefined
}

export interface CompositionUnit {
  readonly split: Split
  readonly lang: Lang
  readonly labelClass: LabelClass
  readonly family?: string | undefined
  readonly distractor?: boolean | undefined
  readonly path?: string | undefined
}

export function resolveCompositionUnits(
  unit: ClassCompositionFile['unit'],
  tasks: readonly CompositionTaskRecord[],
  labels: readonly CompositionLabelRecord[],
): CompositionUnit[] {
  const byTask = labelsByTask(labels)
  const units: CompositionUnit[] = []
  for (const task of tasks) {
    const records = byTask.get(labelKey(task.lang, task.version, task.locale, task.id))
    if (records === undefined) continue
    for (const record of records) {
      if (record.split !== task.split) continue
      collectRecordUnits(unit, task, record, units)
    }
  }
  return units
}

function labelsByTask(
  labels: readonly CompositionLabelRecord[],
): Map<string, CompositionLabelRecord[]> {
  const byTask = new Map<string, CompositionLabelRecord[]>()
  for (const label of labels) {
    if (label.taskId === undefined) continue
    const key = labelKey(label.lang, label.version, label.locale, label.taskId)
    const bucket = byTask.get(key)
    if (bucket === undefined) byTask.set(key, [label])
    else bucket.push(label)
  }
  return byTask
}

function collectRecordUnits(
  unit: ClassCompositionFile['unit'],
  task: CompositionTaskRecord,
  record: CompositionLabelRecord,
  units: CompositionUnit[],
): void {
  if (unit === 'routing_outcome') {
    if (record.routingOutcome !== undefined) {
      units.push(toUnit(task, record.routingOutcome, record.path))
    }
    return
  }
  for (const label of record.speakerLabels ?? []) {
    units.push(toUnit(task, label, record.path))
  }
}

export interface DeclaredSlice {
  readonly split: Split
  readonly lang: Lang
  readonly slice: CompositionSlice
}

export interface DeclaredSimulatedSlice {
  readonly split: Split
  readonly lang: Lang
  readonly slice: SimulatedProfileSlice
}

export function declaredSlices(composition: ClassCompositionFile): DeclaredSlice[] {
  return collectDeclaredSlices(composition.splits)
}

export function declaredSimulatedSlices(
  composition: SimulatedCompositionFile,
): DeclaredSimulatedSlice[] {
  return collectDeclaredSlices(composition.splits)
}

export function declaredSliceLocations(
  composition: CompositionFile,
): Array<{ readonly split: Split; readonly lang: Lang }> {
  return collectDeclaredSlices<unknown>(composition.splits).map(({ split, lang }) => ({
    split,
    lang,
  }))
}

function collectDeclaredSlices<Slice>(
  splits: Partial<Record<Split, Partial<Record<Lang, Slice>>>>,
): Array<{ readonly split: Split; readonly lang: Lang; readonly slice: Slice }> {
  const declared: Array<{ readonly split: Split; readonly lang: Lang; readonly slice: Slice }> = []
  for (const split of SPLITS) {
    const languages = splits[split]
    if (languages === undefined) continue
    for (const lang of LANGS) {
      const slice = languages[lang]
      if (slice === undefined) continue
      declared.push({ split, lang, slice })
    }
  }
  return declared
}

export function sliceKey(split: Split, lang: Lang): string {
  return `${split}/${lang}`
}

function toUnit(
  task: CompositionTaskRecord,
  label: CompositionLabelFields,
  path: string | undefined,
): CompositionUnit {
  return {
    split: task.split,
    lang: task.lang,
    labelClass: labelClass(label),
    family: label.family,
    distractor: label.distractor,
    path,
  }
}

function labelKey(lang: string, version: string, locale: string, taskId: string): string {
  return `${lang}\u0000${version}\u0000${locale}\u0000${taskId}`
}

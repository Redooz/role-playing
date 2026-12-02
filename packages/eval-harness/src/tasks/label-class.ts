export const LABEL_CLASSES = ['speak', 'silence', 'mixed'] as const

export type LabelClass = (typeof LABEL_CLASSES)[number]

export interface LabelClassInput {
  readonly acceptablePersonaIds: readonly string[]
  readonly allowUserYield: boolean
}

export function labelClass(label: LabelClassInput): LabelClass {
  if (label.acceptablePersonaIds.length > 0) return label.allowUserYield ? 'mixed' : 'speak'
  if (!label.allowUserYield) {
    throw new Error('a label must accept at least one persona or learner yield')
  }
  return 'silence'
}

import type { Lang } from '../tasks/schema.js'
import type { TranscriptRecord, Violation } from '@rp/session-core'
import type { TrialSpeechMetrics } from './speech.js'
import type { TrialV1Diagnostics } from './v1-invariants.js'
import type { GraderKind, RunManifest } from './manifest.js'
import type { GoldenEntry, TaskEntry } from '../tasks/schema.js'

export interface TrialRecord {
  readonly round: number
  readonly taskId: string
  readonly lang: Lang
  readonly ok: boolean
  readonly records: readonly TranscriptRecord[]
  readonly jsonl?: string
  readonly transcriptSha256?: string
  readonly transcriptPath?: string
  readonly violations: readonly Violation[]
  readonly schemaValid: boolean
  readonly sequenceValid: boolean
  readonly contentClassValid: boolean
  readonly speech?: TrialSpeechMetrics
  readonly v1Diagnostics?: TrialV1Diagnostics
  readonly task?: TaskEntry
  readonly golden?: GoldenEntry
  readonly error?: string
  readonly providerOutage: boolean
}

export interface GraderContext {
  readonly manifest: RunManifest
  readonly trials: readonly TrialRecord[]
}

export interface SemanticGrade {
  readonly trialId: string
  readonly axis: string
  readonly metric: string
  readonly question: string
  readonly probability: number
  readonly threshold: number
  readonly distribution: Readonly<Record<string, number>>
  readonly locale?: string
  readonly servedModel: string
  readonly cacheHit: boolean
}

export interface Grader {
  readonly id: string
  readonly kind: GraderKind
  readonly version: string
  readonly rubricVersion?: string
  readonly model?: string
  score(context: GraderContext): Promise<Readonly<Record<string, number>>>
  details?(context: GraderContext): Promise<readonly SemanticGrade[]>
}

export const DETERMINISTIC_GRADER_ID = 'deterministic-invariants'
export const DETERMINISTIC_GRADER_KIND = 'code'
export const DETERMINISTIC_GRADER_VERSION = '1.0.0'

export const METRIC_DETERMINISTIC_RATE = 'replay.deterministic_rate'
export const METRIC_GUARD_VIOLATIONS = 'transcript.guard_violations'
export const METRIC_SCHEMA_VALID_RATE = 'transcript.schema_valid_rate'
export const METRIC_CONTENT_CLASS_RATE = 'transcript.content_class_rate'
export const METRIC_FAILURE_RATE = 'run.failure_rate'
export const METRIC_PLAIN_TEXT_RATE = 'response.plain_text_rate'
export const METRIC_EMOJI_COUNT = 'response.emoji_count'
export const METRIC_MARKDOWN_COUNT = 'response.markdown_count'

export function createDeterministicInvariantGrader(): Grader {
  return {
    id: DETERMINISTIC_GRADER_ID,
    kind: DETERMINISTIC_GRADER_KIND,
    version: DETERMINISTIC_GRADER_VERSION,
    score(context) {
      return Promise.resolve(scoreInvariants(context))
    },
  }
}

function scoreInvariants(context: GraderContext): Record<string, number> {
  const attempts = context.trials.length
  const completed = context.trials.filter((trial) => trial.ok)

  const schemaValidRate =
    completed.length === 0
      ? 0
      : completed.filter((trial) => trial.schemaValid).length / completed.length

  const contentClassRate =
    completed.length === 0
      ? 0
      : completed.filter((trial) => trial.contentClassValid).length / completed.length

  const guardViolations = completed.reduce((total, trial) => total + trial.violations.length, 0)

  const failureRate = attempts === 0 ? 1 : (attempts - completed.length) / attempts

  const speech = completed.map((trial) => trial.speech).filter((value) => value !== undefined)
  const plainTextRate =
    speech.length === 0
      ? 0
      : speech.filter((metrics) => metrics.plainTextRate === 1).length / speech.length
  const emojiCount = speech.reduce((total, metrics) => total + metrics.emojiCount, 0)
  const markdownCount = speech.reduce((total, metrics) => total + metrics.markdownCount, 0)

  return {
    [METRIC_DETERMINISTIC_RATE]: deterministicRate(completed),
    [METRIC_GUARD_VIOLATIONS]: guardViolations,
    [METRIC_SCHEMA_VALID_RATE]: schemaValidRate,
    [METRIC_CONTENT_CLASS_RATE]: contentClassRate,
    [METRIC_FAILURE_RATE]: failureRate,
    [METRIC_PLAIN_TEXT_RATE]: plainTextRate,
    [METRIC_EMOJI_COUNT]: emojiCount,
    [METRIC_MARKDOWN_COUNT]: markdownCount,
  }
}

function deterministicRate(completed: readonly TrialRecord[]): number {
  const groups = new Map<string, string[]>()

  for (const trial of completed) {
    if (trial.jsonl === undefined) continue
    const key = `${trial.lang}\u0000${trial.taskId}`
    const values = groups.get(key)
    if (values === undefined) {
      groups.set(key, [trial.jsonl])
    } else {
      values.push(trial.jsonl)
    }
  }

  if (groups.size === 0) return 0

  let deterministic = 0
  for (const values of groups.values()) {
    const first = values[0]
    if (first === undefined) continue
    if (values.every((value) => value === first)) deterministic += 1
  }

  return deterministic / groups.size
}

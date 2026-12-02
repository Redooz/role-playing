import type { JevError } from './errors.js'

export type JevLang = 'en' | 'fr'

export type JevState = string | Record<string, unknown> | readonly unknown[]

export interface JevNoulCriteria {
  readonly true: string
  readonly false: string
}

export interface JevNoulQuestion {
  readonly type: 'noul'
  readonly instructions: string
  readonly criteria: JevNoulCriteria
}

export interface JevChoiceQuestion {
  readonly type: 'choice'
  readonly instructions: string
  readonly criteria: Readonly<Record<string, string>>
}

export interface JevScoreQuestion {
  readonly type: 'score'
  readonly instructions: string
  readonly criteria: readonly string[]
}

export type JevQuestion = JevNoulQuestion | JevChoiceQuestion | JevScoreQuestion

export interface JevQuestionMetadata {
  readonly id: string
  readonly lang: JevLang
  readonly locale?: string
  readonly rubricVersion: string
  readonly graderVersion: string
  readonly extractionVersion: string
}

export interface JevJudgment {
  readonly metadata: JevQuestionMetadata
  readonly state: JevState
  readonly question: JevQuestion
}

export type JevQuestionSet = Readonly<Record<string, JevQuestion>>

export interface JevBatchJudgment {
  readonly metadata: JevQuestionMetadata
  readonly state: JevState
  readonly questions: JevQuestionSet
}

export interface JevRequestPayload {
  readonly model: string
  readonly state: JevState
  readonly questions: Readonly<Record<string, JevQuestion>>
}

export interface JevUsage {
  readonly input_tokens: number
  readonly output_tokens: number
  readonly cost?: number
}

export interface JevNoulAnswer {
  readonly type: 'noul'
  readonly noul: number
}

export interface JevChoiceAnswer {
  readonly type: 'choice'
  readonly choice: string
  readonly probabilities: Readonly<Record<string, number>>
  readonly confidence?: number
}

export interface JevScoreAnswer {
  readonly type: 'score'
  readonly score: number
  readonly probabilities: Readonly<Record<string, number>>
  readonly confidence?: number
  readonly legend?: Readonly<Record<string, string>>
}

export type JevAnswer = JevNoulAnswer | JevChoiceAnswer | JevScoreAnswer

export interface JevResponse {
  readonly model: string
  readonly answers: Readonly<Record<string, JevAnswer>>
  readonly usage: JevUsage
  readonly id?: string
  readonly provider?: string
}

export interface JevNoulDistribution {
  readonly kind: 'noul'
  readonly probabilityYes: number
  readonly probabilityNo: number
}

export interface JevChoiceDistribution {
  readonly kind: 'choice'
  readonly choice: string
  readonly probabilities: Readonly<Record<string, number>>
  readonly confidence?: number
}

export interface JevScoreDistribution {
  readonly kind: 'score'
  readonly score: number
  readonly probabilities: Readonly<Record<string, number>>
  readonly confidence?: number
  readonly legend?: Readonly<Record<string, string>>
}

export type JevDistribution = JevNoulDistribution | JevChoiceDistribution | JevScoreDistribution

export interface JevCacheStatus {
  readonly key: string | null
  readonly hit: boolean
  readonly stored: boolean
}

export interface JevJudgmentSuccess {
  readonly ok: true
  readonly questionId: string
  readonly request: JevRequestPayload
  readonly response: JevResponse
  readonly raw: unknown
  readonly distribution: JevDistribution
  readonly usage: JevUsage
  readonly servedModel: string
  readonly cache: JevCacheStatus
}

export interface JevJudgmentFailure {
  readonly ok: false
  readonly questionId: string
  readonly error: JevError
  readonly cache: JevCacheStatus
}

export type JevResult = JevJudgmentSuccess | JevJudgmentFailure

export interface JevBatchSuccess {
  readonly ok: true
  readonly questionIds: readonly string[]
  readonly request: JevRequestPayload
  readonly response: JevResponse
  readonly raw: unknown
  readonly answers: Readonly<Record<string, JevAnswer>>
  readonly distributions: Readonly<Record<string, JevDistribution>>
  readonly usage: JevUsage
  readonly servedModel: string
  readonly cache: JevCacheStatus
}

export interface JevBatchFailure {
  readonly ok: false
  readonly questionIds: readonly string[]
  readonly error: JevError
  readonly cache: JevCacheStatus
}

export type JevBatchResult = JevBatchSuccess | JevBatchFailure

export interface JevGrader {
  grade(judgment: JevJudgment): Promise<JevResult>
}

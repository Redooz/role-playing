export const SESSION_DIRECTOR_CUES = [
  'push_back',
  'probe',
  'clarify',
  'concede',
  'wrap_up',
  'neutral',
] as const

export type SessionDirectorCue = (typeof SESSION_DIRECTOR_CUES)[number]

export const SESSION_DIRECTOR_CLOSURES = ['none', 'wrap_up_next', 'already_closed'] as const

export type SessionDirectorClosure = (typeof SESSION_DIRECTOR_CLOSURES)[number]

export interface SessionDirectorDecision {
  readonly speaker: string
  readonly nextPhase?: string
  readonly cue: SessionDirectorCue
  readonly closure: SessionDirectorClosure
  readonly cueNote?: string
}

export interface SessionDirectorPhase {
  readonly id: string
  readonly goal: string
  readonly resistance: string
  readonly exitSignal: string
}

export interface SessionDirectorMessage {
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly personaId?: string
}

export interface SessionDirectorContext {
  readonly messages: readonly SessionDirectorMessage[]
  readonly phase: SessionDirectorPhase | undefined
  readonly phases: readonly SessionDirectorPhase[]
  readonly turnNumber: number
  readonly maxTurns: number
}

export interface SessionDirectorPort<Input> {
  readonly modelId: string
  decide(input: Input, options: { readonly signal: AbortSignal }): Promise<SessionDirectorDecision>
}

export interface SessionTurnStage {
  readonly phase: SessionDirectorPhase | undefined
  readonly cue: SessionDirectorCue
  readonly cueNote: string | undefined
  readonly closure: SessionDirectorClosure
}

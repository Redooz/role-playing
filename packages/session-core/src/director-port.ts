/**
 * Structural Director port for the session driver (V1 D3).
 *
 * `session-core` stays the lower layer: it declares the shape the driver calls
 * and `@rp/director` implements it. The union values match
 * `packages/director`'s contract; a mismatch fails structural typing at the
 * composition root.
 */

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

/** One resistance phase, structurally compatible with `ScenarioPhase`. */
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

/** What the driver hands to `buildDirectorInput` after a turn commits. */
export interface SessionDirectorContext {
  readonly messages: readonly SessionDirectorMessage[]
  readonly phase: SessionDirectorPhase | undefined
  readonly phases: readonly SessionDirectorPhase[]
  readonly turnNumber: number
  readonly maxTurns: number
}

export interface SessionDirectorPort<Input> {
  /** Model id for telemetry; never a secret. */
  readonly modelId: string
  decide(input: Input, options: { readonly signal: AbortSignal }): Promise<SessionDirectorDecision>
}

/** Input to `renderTurnCue`, mapped by the composition root to plain text. */
export interface SessionTurnStage {
  readonly phase: SessionDirectorPhase | undefined
  readonly cue: SessionDirectorCue
  readonly cueNote: string | undefined
  readonly closure: SessionDirectorClosure
}

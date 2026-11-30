import type { ScenarioPhase } from '@rp/scenario-kit'

/**
 * Runtime turn-stage directives (V1 D2).
 *
 * A pure renderer for the short, plain-text directive a Director decision adds
 * to the **session pack** on post-greeting turns. Phases and cues never touch
 * the greeting pack, so adding them cannot slow down or change the first word.
 *
 * This module reads no clock, environment, file or provider.
 */

/** Tactical cue the Director can attach to the next persona turn. */
export const TURN_CUES = ['push_back', 'probe', 'clarify', 'concede', 'wrap_up', 'neutral'] as const

export type TurnCue = (typeof TURN_CUES)[number]

/** How the Director wants the conversation to end. */
export const DIRECTOR_CLOSURES = ['none', 'wrap_up_next', 'already_closed'] as const

export type DirectorClosure = (typeof DIRECTOR_CLOSURES)[number]

export interface TurnStageDirectionInput {
  /** Current resistance phase, when the scenario declares a phase arc. */
  readonly phase?: ScenarioPhase
  readonly cue: TurnCue
  /** Optional single-line pushback hint from the Director, already sanitised. */
  readonly cueNote?: string
  readonly closure: DirectorClosure
}

const CUE_INSTRUCTIONS: Readonly<Record<TurnCue, string>> = {
  push_back: 'Push back on the vague or incomplete answer before moving on.',
  probe: 'Ask one concrete question that makes the learner be specific.',
  clarify: 'Restate the unclear point and ask the learner to confirm it.',
  concede: "Acknowledge the learner's point and move toward agreement.",
  wrap_up: 'Confirm the agreement briefly and close the conversation.',
  neutral: 'Continue the conversation naturally.',
}

/**
 * Render the stage directive. Deterministic, plain text, and empty-safe: a
 * caller injects the result only in the session pack, never in the greeting
 * pack.
 */
export function renderTurnStageDirection(input: TurnStageDirectionInput): string {
  const lines = ['TURN STAGE']

  if (input.phase !== undefined) {
    lines.push(`Phase: ${input.phase.id}. Goal: ${input.phase.goal}`)
    lines.push(`Resistance: ${input.phase.resistance}`)
    lines.push(`Advance when: ${input.phase.exitSignal}`)
  }

  lines.push(`Cue: ${CUE_INSTRUCTIONS[input.cue]}`)

  if (input.cueNote !== undefined && input.cueNote.trim() !== '') {
    lines.push(`This turn: ${input.cueNote.trim()}`)
  }

  if (input.closure === 'wrap_up_next') {
    lines.push(
      'This is the closing turn: confirm the agreement and end the conversation naturally.',
    )
  }
  if (input.closure === 'already_closed') {
    lines.push('The conversation is already closed. Do not add another turn.')
  }

  return lines.join('\n')
}

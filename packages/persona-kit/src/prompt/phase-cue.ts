import type { ScenarioPhase } from '@rp/scenario-kit'

export const TURN_CUES = ['push_back', 'probe', 'clarify', 'concede', 'wrap_up', 'neutral'] as const

export type TurnCue = (typeof TURN_CUES)[number]

export const DIRECTOR_CLOSURES = ['none', 'wrap_up_next', 'already_closed'] as const

export type DirectorClosure = (typeof DIRECTOR_CLOSURES)[number]

export interface TurnStageDirectionInput {
  readonly phase?: ScenarioPhase
  readonly cue: TurnCue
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

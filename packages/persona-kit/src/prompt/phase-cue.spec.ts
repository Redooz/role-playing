import type { ScenarioPhase } from '@rp/scenario-kit'
import { describe, expect, it } from 'vitest'
import {
  DIRECTOR_CLOSURES,
  TURN_CUES,
  renderTurnStageDirection,
  type TurnCue,
} from './phase-cue.js'

const phase: ScenarioPhase = {
  id: 'negotiation',
  goal: 'Agree a concrete interim deliverable.',
  resistance: 'Push back on any promise without a date.',
  exitSignal: 'The learner offers Friday numbers and a Monday draft.',
}

const CUE_LINES: Readonly<Record<TurnCue, string>> = {
  push_back: 'Push back on the vague or incomplete answer before moving on.',
  probe: 'Ask one concrete question that makes the learner be specific.',
  clarify: 'Restate the unclear point and ask the learner to confirm it.',
  concede: "Acknowledge the learner's point and move toward agreement.",
  wrap_up: 'Confirm the agreement briefly and close the conversation.',
  neutral: 'Continue the conversation naturally.',
}

describe('renderTurnStageDirection', () => {
  it('renders every cue as plain text', () => {
    for (const cue of TURN_CUES) {
      const text = renderTurnStageDirection({ cue, closure: 'none' })
      expect(text).toContain(`Cue: ${CUE_LINES[cue]}`)
      expect(text).not.toMatch(/[#*_`]/u)
      expect(text.startsWith('TURN STAGE\n')).toBe(true)
    }
  })

  it('renders the phase goal, resistance and exit signal when present', () => {
    const text = renderTurnStageDirection({ phase, cue: 'probe', closure: 'none' })
    expect(text).toContain('Phase: negotiation. Goal: Agree a concrete interim deliverable.')
    expect(text).toContain('Resistance: Push back on any promise without a date.')
    expect(text).toContain('Advance when: The learner offers Friday numbers and a Monday draft.')
  })

  it('omits the phase block when the scenario has no phases', () => {
    const text = renderTurnStageDirection({ cue: 'neutral', closure: 'none' })
    expect(text).not.toContain('Phase:')
    expect(text).not.toContain('Resistance:')
    expect(text).not.toContain('Advance when:')
  })

  it('adds a trimmed cue note only when one is given', () => {
    expect(
      renderTurnStageDirection({
        cue: 'push_back',
        cueNote: '  That date is still vague.  ',
        closure: 'none',
      }),
    ).toContain('This turn: That date is still vague.')
    expect(
      renderTurnStageDirection({ cue: 'push_back', cueNote: '   ', closure: 'none' }),
    ).not.toContain('This turn:')
  })

  it('renders each closure state distinctly', () => {
    const directions = DIRECTOR_CLOSURES.map((closure) =>
      renderTurnStageDirection({ cue: 'wrap_up', closure }),
    )
    expect(directions[0]).not.toContain('closing turn')
    expect(directions[0]).not.toContain('already closed')
    expect(directions[1]).toContain('This is the closing turn')
    expect(directions[2]).toContain('already closed')
    expect(new Set(directions).size).toBe(3)
  })

  it('is deterministic', () => {
    const input = { phase, cue: 'concede', cueNote: 'Good, move on.', closure: 'none' } as const
    expect(renderTurnStageDirection(input)).toBe(renderTurnStageDirection(input))
  })
})

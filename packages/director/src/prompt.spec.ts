import { describe, expect, it } from 'vitest'
import type { DirectorInput } from './contracts.js'
import { buildDirectorPrompt } from './prompt.js'

const input: DirectorInput = {
  scenarioBrief: 'A manager checks a report due Friday. The learner is a junior analyst.',
  currentPhase: 'negotiation',
  exitSignal: 'The learner offers Friday numbers and a Monday draft.',
  personas: [
    {
      id: 'manager',
      displayName: 'Katherine Brooks',
      role: 'Engineering manager',
      stance: 'Protect the deadline without hiding the risk.',
    },
    {
      id: 'peer',
      displayName: 'Sam Carter',
      role: 'Software engineer',
      stance: 'Keep the handoff concrete.',
    },
  ],
  eligiblePersonas: ['manager'],
  phases: ['opening_pushback', 'negotiation', 'wrap_up'],
  recentTurns: [
    { role: 'user', text: 'I need more time.' },
    { role: 'assistant', text: 'How much time, and what is unfinished?' },
    { role: 'user', text: 'Maybe a couple of days.' },
  ],
  turnNumber: 3,
  maxTurns: 8,
}

describe('buildDirectorPrompt', () => {
  it('carries the scenario, phase arc, exit signal and budget', () => {
    const prompt = buildDirectorPrompt(input)
    expect(prompt).toContain(input.scenarioBrief)
    expect(prompt).toContain('PHASE: negotiation')
    expect(prompt).toContain(`ADVANCE WHEN: ${input.exitSignal}`)
    expect(prompt).toContain('PHASES IN ORDER: opening_pushback -> negotiation -> wrap_up')
    expect(prompt).toContain('BUDGET: turn 3 of at most 8.')
  })

  it('lists personas with their stance and only the eligible speaker', () => {
    const prompt = buildDirectorPrompt(input)
    expect(prompt).toContain('manager (Katherine Brooks, Engineering manager)')
    expect(prompt).toContain('peer (Sam Carter, Software engineer)')
    expect(prompt).toContain('ELIGIBLE: manager')
  })

  it('renders recent turns oldest first with speaker labels', () => {
    const prompt = buildDirectorPrompt(input)
    expect(prompt.indexOf('Learner: I need more time.')).toBeLessThan(
      prompt.indexOf('Persona: How much time, and what is unfinished?'),
    )
    expect(prompt).toContain('Learner: Maybe a couple of days.')
  })

  it('states the exact JSON keys and forbids chain-of-thought', () => {
    const prompt = buildDirectorPrompt(input)
    expect(prompt).toContain('Return one compact JSON object and nothing else. Do not explain.')
    expect(prompt).toContain('"closure":"none|wrap_up_next|already_closed"')
  })

  it('handles an empty history', () => {
    expect(buildDirectorPrompt({ ...input, recentTurns: [] })).toContain('(none yet)')
  })

  it('is deterministic', () => {
    expect(buildDirectorPrompt(input)).toBe(buildDirectorPrompt(input))
  })
})

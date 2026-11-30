import { describe, expect, it } from 'vitest'
import { createCallbackDirector, createCannedDirector } from './canned.js'
import type { DirectorDecision, DirectorInput } from './contracts.js'

const input: DirectorInput = {
  scenarioBrief: 'A manager checks a report. The learner is a junior analyst.',
  currentPhase: 'opening_pushback',
  personas: [{ id: 'manager', displayName: 'Katherine', role: 'Manager', stance: 'Protect it.' }],
  eligiblePersonas: ['manager'],
  phases: ['opening_pushback', 'wrap_up'],
  recentTurns: [],
  turnNumber: 1,
  maxTurns: 6,
}

describe('canned director', () => {
  it('returns decisions in order and reports its model id', async () => {
    const decisions: DirectorDecision[] = [
      { speaker: 'manager', cue: 'push_back', closure: 'none' },
      { speaker: 'manager', cue: 'wrap_up', closure: 'wrap_up_next' },
    ]
    const director = createCannedDirector(decisions)
    expect(director.modelId).toBe('canned/director')
    await expect(director.decide(input, { signal: new AbortController().signal })).resolves.toEqual(
      decisions[0],
    )
    await expect(director.decide(input, { signal: new AbortController().signal })).resolves.toEqual(
      decisions[1],
    )
  })

  it('fails loudly when the script is exhausted', async () => {
    const director = createCannedDirector([])
    await expect(director.decide(input, { signal: new AbortController().signal })).rejects.toThrow(
      /no decision for call 1/u,
    )
  })

  it('runs a callback director', async () => {
    const director = createCallbackDirector(
      () => ({ speaker: 'manager', cue: 'probe', closure: 'none' }),
      { modelId: 'test/director' },
    )
    expect(director.modelId).toBe('test/director')
    await expect(director.decide(input, { signal: new AbortController().signal })).resolves.toEqual(
      {
        speaker: 'manager',
        cue: 'probe',
        closure: 'none',
      },
    )
  })
})

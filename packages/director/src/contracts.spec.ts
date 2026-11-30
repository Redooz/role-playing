import { describe, expect, it } from 'vitest'
import {
  DIRECTOR_DECISION_JSON_SCHEMA,
  directorDecisionSchema,
  directorInputSchema,
  type DirectorInput,
} from './contracts.js'

const input: DirectorInput = {
  scenarioBrief: 'A manager checks a report due Friday. The learner is a junior analyst.',
  currentPhase: 'opening_pushback',
  exitSignal: 'The learner names the missing figures.',
  personas: [
    {
      id: 'manager',
      displayName: 'Katherine Brooks',
      role: 'Engineering manager',
      stance: 'Protect the deadline without hiding the risk.',
    },
  ],
  eligiblePersonas: ['manager'],
  phases: ['opening_pushback', 'negotiation', 'wrap_up'],
  recentTurns: [{ role: 'user', text: 'I need more time.' }],
  turnNumber: 1,
  maxTurns: 8,
}

describe('director contracts', () => {
  it('parses a full input', () => {
    expect(directorInputSchema.parse(input)).toEqual(input)
  })

  it('rejects an input with more than eight recent turns', () => {
    expect(() =>
      directorInputSchema.parse({
        ...input,
        recentTurns: Array.from({ length: 9 }, () => ({ role: 'user', text: 'hi' })),
      }),
    ).toThrow()
  })

  it('accepts one decision per cue and closure', () => {
    for (const cue of ['push_back', 'probe', 'clarify', 'concede', 'wrap_up', 'neutral'] as const) {
      for (const closure of ['none', 'wrap_up_next', 'already_closed'] as const) {
        expect(directorDecisionSchema.safeParse({ speaker: 'manager', cue, closure }).success).toBe(
          true,
        )
      }
    }
  })

  it('rejects an unknown cue, closure and missing speaker', () => {
    expect(
      directorDecisionSchema.safeParse({ speaker: 'manager', cue: 'shout', closure: 'none' })
        .success,
    ).toBe(false)
    expect(
      directorDecisionSchema.safeParse({ speaker: 'manager', cue: 'probe', closure: 'later' })
        .success,
    ).toBe(false)
    expect(directorDecisionSchema.safeParse({ cue: 'probe', closure: 'none' }).success).toBe(false)
  })

  it('caps cueNote at sixty characters', () => {
    expect(
      directorDecisionSchema.safeParse({
        speaker: 'manager',
        cue: 'push_back',
        closure: 'none',
        cueNote: 'x'.repeat(61),
      }).success,
    ).toBe(false)
    expect(
      directorDecisionSchema.safeParse({
        speaker: 'manager',
        cue: 'push_back',
        closure: 'none',
        cueNote: 'x'.repeat(60),
      }).success,
    ).toBe(true)
  })

  it('exports a strict JSON schema for guided decoding', () => {
    expect(DIRECTOR_DECISION_JSON_SCHEMA).toMatchObject({
      type: 'object',
      additionalProperties: false,
    })
    expect(DIRECTOR_DECISION_JSON_SCHEMA['required']).toEqual(
      expect.arrayContaining(['speaker', 'cue', 'closure']),
    )
  })
})

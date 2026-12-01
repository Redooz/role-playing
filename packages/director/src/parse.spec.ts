import { describe, expect, it } from 'vitest'
import {
  DIRECTOR_CUE_ORDER,
  DirectorParseError,
  parseDirectorDecision,
  sanitizeCueNote,
  type DirectorParseContext,
} from './parse.js'

const context: DirectorParseContext = {
  eligiblePersonas: ['manager', 'peer'],
  phases: ['opening_pushback', 'negotiation', 'wrap_up'],
  currentPhase: 'opening_pushback',
}

function parse(value: unknown, overrides: Partial<DirectorParseContext> = {}) {
  return parseDirectorDecision(JSON.stringify(value), { ...context, ...overrides })
}

describe('parseDirectorDecision', () => {
  it('accepts a valid decision and keeps it compact', () => {
    expect(
      parse({
        speaker: 'manager',
        nextPhase: 'negotiation',
        cue: 'push_back',
        closure: 'none',
        cueNote: 'That date is still vague.',
      }),
    ).toEqual({
      speaker: 'manager',
      nextPhase: 'negotiation',
      cue: 'push_back',
      closure: 'none',
      cueNote: 'That date is still vague.',
    })
  })

  it('accepts a hard yield speaker', () => {
    expect(parse({ speaker: 'yield', cue: 'neutral', closure: 'none' }).speaker).toBe('yield')
  })

  it('rejects malformed JSON', () => {
    expect(() => parseDirectorDecision('not json', context)).toThrow(DirectorParseError)
    try {
      parseDirectorDecision('not json', context)
    } catch (error) {
      expect((error as DirectorParseError).reason).toBe('invalid_json')
    }
  })

  it('rejects a speaker outside the eligible personas', () => {
    expect(() => parse({ speaker: 'client', cue: 'probe', closure: 'none' })).toThrow(
      /not an eligible persona/u,
    )
  })

  it('rejects an undeclared phase', () => {
    expect(() =>
      parse({ speaker: 'manager', nextPhase: 'closing', cue: 'probe', closure: 'none' }),
    ).toThrow(/undeclared phase/u)
  })

  it('rejects a backwards phase move', () => {
    expect(() =>
      parse(
        { speaker: 'manager', nextPhase: 'opening_pushback', cue: 'probe', closure: 'none' },
        { currentPhase: 'negotiation' },
      ),
    ).toThrow(/not monotonic/u)
  })

  it('allows staying on the current phase or advancing forward (including jumping to wrap_up)', () => {
    expect(
      parse({ speaker: 'manager', nextPhase: 'opening_pushback', cue: 'probe', closure: 'none' })
        .nextPhase,
    ).toBe('opening_pushback')
    expect(
      parse({ speaker: 'manager', nextPhase: 'negotiation', cue: 'probe', closure: 'none' })
        .nextPhase,
    ).toBe('negotiation')
    expect(
      parse({ speaker: 'manager', nextPhase: 'wrap_up', cue: 'wrap_up', closure: 'wrap_up_next' })
        .nextPhase,
    ).toBe('wrap_up')
  })

  it('accepts any declared phase when the current phase is unknown', () => {
    expect(
      parse(
        { speaker: 'manager', nextPhase: 'wrap_up', cue: 'concede', closure: 'none' },
        { currentPhase: 'none' },
      ).nextPhase,
    ).toBe('wrap_up')
  })

  it('sanitises a cueNote and omits an empty one', () => {
    expect(
      parse({
        speaker: 'manager',
        cue: 'push_back',
        closure: 'none',
        cueNote: '**Too** vague  now',
      }).cueNote,
    ).toBe('Too vague now')
    expect(
      parse({ speaker: 'manager', cue: 'push_back', closure: 'none', cueNote: '```' }).cueNote,
    ).toBeUndefined()
  })

  it('rejects a cueNote over sixty characters at the schema boundary', () => {
    expect(() =>
      parse({ speaker: 'manager', cue: 'push_back', closure: 'none', cueNote: 'x'.repeat(61) }),
    ).toThrow(/failed the decision schema/u)
  })

  it('keeps the cue order stable', () => {
    expect(DIRECTOR_CUE_ORDER).toHaveLength(6)
  })
})

describe('sanitizeCueNote', () => {
  it('strips control characters, markdown and emoji', () => {
    expect(sanitizeCueNote('  Ask\u0000 about `scope` #now 😀 ')).toBe('Ask about scope now')
  })

  it('returns undefined for undefined and blank input', () => {
    expect(sanitizeCueNote(undefined)).toBeUndefined()
    expect(sanitizeCueNote('   ')).toBeUndefined()
  })
})

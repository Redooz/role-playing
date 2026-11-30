import { personaById } from '@rp/persona-kit'
import { scenarioVariant, scenarioById } from '@rp/scenario-kit'
import { describe, expect, it } from 'vitest'
import { createCliDirector, shouldCreateCliDirector } from './director.adapter.js'

const scenario = scenarioById('request-deadline-extension')

function create() {
  return createCliDirector({
    apiKey: 'key',
    apiSecret: 'secret',
    baseUrl: 'https://proxy.example/v1',
    scenario: scenarioVariant(scenario, 'en'),
    personas: [personaById('manager')],
    eligiblePersonaId: 'manager',
    locale: 'en',
  })
}

describe('shouldCreateCliDirector', () => {
  const phases = scenario.variants['en']!.phases

  it('wires only a live single-persona session with a phase arc', () => {
    expect(shouldCreateCliDirector({ personaCount: 1, disabled: false, phases })).toBe(true)
    expect(shouldCreateCliDirector({ personaCount: 2, disabled: false, phases })).toBe(false)
    expect(shouldCreateCliDirector({ personaCount: 1, disabled: true, phases })).toBe(false)
    expect(shouldCreateCliDirector({ personaCount: 1, disabled: false, phases: undefined })).toBe(
      false,
    )
    expect(shouldCreateCliDirector({ personaCount: 1, disabled: false, phases: [] })).toBe(false)
  })
})

describe('createCliDirector', () => {
  it('exposes the scenario phases and the Director adapter', () => {
    const wiring = create()
    expect(wiring.director.modelId).toBe('livekit/google/gemma-4-31b-it')
    expect(wiring.directorPhases.map((phase) => phase.id)).toEqual([
      'opening_pushback',
      'negotiation',
      'wrap_up',
    ])
  })

  it('builds a Director input with and without a current phase', () => {
    const wiring = create()
    const phases = wiring.directorPhases.map((phase) => phase)
    const without = wiring.buildDirectorInput({
      messages: [{ role: 'user', content: 'We need more time.' }],
      phase: undefined,
      phases,
      turnNumber: 2,
      maxTurns: 8,
    })
    expect(without).toMatchObject({
      scenarioBrief:
        'A one-to-one progress check on a quarterly report due on Friday. Learner role: A junior analyst who reports to the manager.',
      currentPhase: 'opening_pushback',
      phases: ['opening_pushback', 'negotiation', 'wrap_up'],
      eligiblePersonas: ['manager'],
      recentTurns: [{ role: 'user', text: 'We need more time.' }],
      turnNumber: 2,
      maxTurns: 8,
    })
    expect(without).not.toHaveProperty('exitSignal')
    expect(without.personas[0]).toMatchObject({ id: 'manager', displayName: 'Katherine Brooks' })

    const withPhase = wiring.buildDirectorInput({
      messages: [],
      phase: phases[1]!,
      phases,
      turnNumber: 3,
      maxTurns: 8,
    })
    expect(withPhase).toMatchObject({
      currentPhase: 'negotiation',
      exitSignal: 'The learner offers headline numbers for Friday and a full draft for Monday.',
      recentTurns: [],
    })
  })

  it('renders the stage direction as plain text', () => {
    const wiring = create()
    const text = wiring.renderTurnCue({
      phase: wiring.directorPhases[0],
      cue: 'push_back',
      cueNote: 'That date is still vague.',
      closure: 'none',
    })
    expect(text).toContain('Phase: opening_pushback')
    expect(text).toContain('Cue: Push back')
    expect(text).toContain('This turn: That date is still vague.')
  })

  it('refuses a scenario without phases', () => {
    expect(() =>
      createCliDirector({
        apiKey: 'key',
        apiSecret: 'secret',
        baseUrl: 'https://proxy.example/v1',
        scenario: scenarioVariant(scenario, 'fr'),
        personas: [personaById('manager')],
        eligiblePersonaId: 'manager',
        locale: 'fr',
      }),
    ).toThrow(/at least one phase/u)
  })
})

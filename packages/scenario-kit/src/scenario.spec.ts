import { describe, expect, it } from 'vitest'
import {
  SCENARIOS,
  ScenarioVariantMissingError,
  defineScenario,
  scenarioById,
  scenarioVariant,
  type ScenarioSpec,
} from './index.js'

describe('scenario data', () => {
  it('ships every scenario with every seeded locale', () => {
    expect(SCENARIOS).toHaveLength(5)
    for (const scenario of SCENARIOS) {
      expect(Object.keys(scenario.variants).sort()).toEqual(['en', 'en-GB', 'fr', 'fr-CA'])
      for (const variant of Object.values(scenario.variants)) {
        expect(variant.scriptedUser.turns.length).toBeGreaterThanOrEqual(4)
        expect(variant.personaIds).toContain(variant.opening.personaId)
        expect(variant.opening.opensWith).toBeTruthy()
      }
    }
  })

  it('populates the three V1 English arcs and leaves other variants optional', () => {
    const arcIds = new Set([
      'request-deadline-extension',
      'decline-meeting-invitation',
      'clarify-task-in-standup',
    ])
    for (const scenario of SCENARIOS) {
      for (const [locale, variant] of Object.entries(scenario.variants)) {
        if (arcIds.has(scenario.id) && (locale === 'en' || locale === 'en-GB')) {
          expect(variant.phases?.map((phase) => phase.id)).toEqual([
            'opening_pushback',
            'negotiation',
            'wrap_up',
          ])
        } else {
          expect(variant.phases).toBeUndefined()
        }
      }
    }
  })

  it('rejects duplicate phase ids in a phase arc', () => {
    const scenario = scenarioById('request-deadline-extension')
    const en = scenario.variants['en']!
    const broken = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: {
          ...en,
          phases: en.phases!.map((phase, index) =>
            index === 1 ? { ...phase, id: 'opening_pushback' } : phase,
          ),
        },
      },
    }
    expect(() => defineScenario(broken)).toThrow(/duplicate phase id/u)
  })

  it('rejects a phase arc outside the two-to-three phase range', () => {
    const scenario = scenarioById('request-deadline-extension')
    const en = scenario.variants['en']!
    const broken = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: { ...en, phases: [en.phases![0]] },
      },
    }
    expect(() => defineScenario(broken)).toThrow()
  })

  it('keeps one persona in the M2 scenarios and two in the M3b/M3c scenarios', () => {
    const twoPersonaIds = new Set(['standup-scope-change', 'post-demo-handover'])
    const singlePersona = SCENARIOS.filter((scenario) => !twoPersonaIds.has(scenario.id))
    for (const scenario of singlePersona) {
      for (const variant of Object.values(scenario.variants)) {
        expect(variant.personaIds).toHaveLength(1)
      }
    }

    for (const scenarioId of twoPersonaIds) {
      const scenario = scenarioById(scenarioId)
      for (const locale of ['en', 'en-GB', 'fr', 'fr-CA'] as const) {
        const variant = scenarioVariant(scenario, locale)
        expect(variant.personaIds).toEqual(['manager', 'peer'])
        expect(variant.opening.personaId).toBe('manager')
      }
    }
  })

  it('scopes objectives to existing personas and leaves every persona covered', () => {
    const scenario = scenarioById('standup-scope-change')
    for (const variant of Object.values(scenario.variants)) {
      const scopedObjectives = variant.objectives.filter(
        (objective) => objective.personaIds !== undefined,
      )
      expect(scopedObjectives.map((objective) => objective.personaIds)).toEqual([
        ['peer'],
        ['manager'],
      ])
      for (const objective of scopedObjectives) {
        for (const personaId of objective.personaIds ?? []) {
          expect(variant.personaIds).toContain(personaId)
        }
      }
    }
  })

  it('names every handover owner in one fact and scopes both personas', () => {
    const scenario = scenarioById('post-demo-handover')
    for (const locale of ['en', 'en-GB', 'fr', 'fr-CA'] as const) {
      const variant = scenarioVariant(scenario, locale)
      expect(variant.personaIds).toEqual(['manager', 'peer'])
      expect(
        variant.objectives.filter((objective) => objective.personaIds !== undefined),
      ).toHaveLength(2)
      const ownershipFacts = variant.facts.filter((fact) => /owns|responsable/u.test(fact))
      expect(ownershipFacts.length).toBeGreaterThanOrEqual(4)
      for (const personaId of variant.personaIds) {
        expect(
          variant.facts.some(
            (fact) =>
              /owns|responsable/u.test(fact) &&
              fact.includes(
                personaId === 'manager'
                  ? locale.startsWith('fr')
                    ? 'Catherine'
                    : 'Katherine'
                  : locale.startsWith('fr')
                    ? 'Samir'
                    : 'Sam',
              ),
          ),
        ).toBe(true)
      }
    }
  })

  it('selects exactly one locale variant', () => {
    const scenario = scenarioById('request-deadline-extension')
    expect(scenarioVariant(scenario, 'en-GB').locale).toBe('en-GB')
    expect(scenarioVariant(scenario, 'fr-CA').locale).toBe('fr-CA')
    expect(scenarioVariant(scenario, 'fr').locale).toBe('fr')
  })

  it('treats a missing locale as a hard error', () => {
    const scenario = scenarioById('request-deadline-extension')
    const narrowed: ScenarioSpec = {
      ...scenario,
      variants: { en: scenario.variants['en']! },
    }
    expect(() => scenarioVariant(narrowed, 'fr-CA')).toThrow(ScenarioVariantMissingError)
  })

  it('reports the missing scenario, locale and a hard-error message', () => {
    const scenario = scenarioById('request-deadline-extension')
    const narrowed: ScenarioSpec = {
      ...scenario,
      variants: { en: scenario.variants['en']! },
    }
    try {
      scenarioVariant(narrowed, ' FR-ca ')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ScenarioVariantMissingError)
      expect((error as ScenarioVariantMissingError).name).toBe('ScenarioVariantMissingError')
      expect((error as ScenarioVariantMissingError).scenarioId).toBe('request-deadline-extension')
      expect((error as ScenarioVariantMissingError).locale).toBe('fr-CA')
      expect((error as Error).message).toBe(
        'scenario "request-deadline-extension" has no variant for locale "fr-CA"; a missing locale is a hard error, not a fallback',
      )
    }
  })

  it('makes the learner decline in the decline-meeting scenario', () => {
    const scenario = scenarioById('decline-meeting-invitation')
    for (const locale of ['en', 'en-GB', 'fr', 'fr-CA'] as const) {
      const variant = scenarioVariant(scenario, locale)
      expect(variant.scriptedUser.turns[0]?.text).toMatch(
        /doesn't work|doesn't suit|ne me convient pas/u,
      )
    }
  })

  it('keeps the scripted user in the variant language and locale', () => {
    for (const scenario of SCENARIOS) {
      for (const variant of Object.values(scenario.variants)) {
        expect(variant.scriptedUser.lang).toBe(variant.lang)
        expect(variant.scriptedUser.locale).toBe(variant.locale)
      }
    }
  })

  it('rejects a variant whose locale does not match its base language', () => {
    const scenario = scenarioById('request-deadline-extension')
    const broken = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: { ...scenario.variants['en'], locale: 'fr-CA' },
      },
    }
    expect(() => defineScenario(broken)).toThrow()
  })

  it('rejects a variant without an opening instruction', () => {
    const scenario = scenarioById('request-deadline-extension')
    const en = scenario.variants['en']!
    const broken = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: {
          ...en,
          opening: {
            personaId: en.opening.personaId,
            situation: en.opening.situation,
          },
        },
      },
    }
    expect(() => defineScenario(broken)).toThrow(/opensWith/u)
  })

  it('rejects an objective scoped to a persona outside the variant', () => {
    const scenario = scenarioById('standup-scope-change')
    const en = scenario.variants['en']!
    const broken = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: {
          ...en,
          objectives: en.objectives.map((objective) =>
            objective.id === 'assess-impact' ? { ...objective, personaIds: ['client'] } : objective,
          ),
        },
      },
    }
    expect(() => defineScenario(broken)).toThrow(/not listed in personaIds/u)
  })

  it('rejects duplicate persona ids in a variant and in one objective', () => {
    const scenario = scenarioById('standup-scope-change')
    const en = scenario.variants['en']!

    const duplicateVariant = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: { ...en, personaIds: ['manager', 'peer', 'peer'] },
      },
    }
    expect(() => defineScenario(duplicateVariant)).toThrow(/duplicate persona id/u)

    const duplicateObjective = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: {
          ...en,
          objectives: en.objectives.map((objective) =>
            objective.id === 'assess-impact'
              ? { ...objective, personaIds: ['peer', 'peer'] }
              : objective,
          ),
        },
      },
    }
    expect(() => defineScenario(duplicateObjective)).toThrow(/duplicate persona id/u)
  })

  it('requires every persona to be covered by an objective', () => {
    const scenario = scenarioById('standup-scope-change')
    const en = scenario.variants['en']!
    const broken = {
      ...scenario,
      variants: {
        ...scenario.variants,
        en: {
          ...en,
          objectives: en.objectives.filter((objective) => objective.id === 'assess-impact'),
        },
      },
    }
    expect(() => defineScenario(broken)).toThrow(/has no objective/u)
  })
})

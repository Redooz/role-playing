import { scenarioById, scenarioVariant } from '@rp/scenario-kit'
import { describe, expect, it } from 'vitest'
import {
  CannedProviderMissError,
  ProviderUnavailableError,
  type CompletionProvider,
} from './canned-provider.js'
import {
  buildSimulatedLearnerMessages,
  createSimulatedLearner,
  sanitizeLearnerTurn,
} from './simulated-user.js'

const scenario = scenarioById('request-deadline-extension')
const scenarioCopy = scenarioVariant(scenario, 'en')

describe('buildSimulatedLearnerMessages', () => {
  it('includes facts and objectives while excluding scenario phase resistance and exitSignals', () => {
    for (const profile of ['cooperative-b2', 'vague-hesitant-b2'] as const) {
      const messages = buildSimulatedLearnerMessages({
        profile,
        scenario,
        locale: 'en',
        personaDisplayName: 'Alex',
        personaRole: 'Engineering Manager',
        history: [{ role: 'assistant', content: 'Hi, do you have a quick minute?' }],
      })

      const systemText = messages[0]?.content ?? ''
      expect(messages[0]?.role).toBe('system')
      expect(systemText).toContain(scenarioCopy.learnerRole)
      expect(systemText).toContain(profile)
      for (const fact of scenarioCopy.facts) {
        expect(systemText).toContain(fact)
      }
      for (const objective of scenarioCopy.objectives) {
        expect(systemText).toContain(objective.description)
      }
      for (const phase of scenarioCopy.phases ?? []) {
        expect(systemText).not.toContain(phase.resistance)
        expect(systemText).not.toContain(phase.exitSignal)
        expect(systemText).not.toContain(phase.goal)
      }
      expect(messages.at(-1)?.role).toBe('user')
    }
  })

  it('flips persona/learner roles across turns and always ends with a user message', () => {
    const emptyHistory = buildSimulatedLearnerMessages({
      profile: 'cooperative-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      history: [],
    })
    expect(emptyHistory).toHaveLength(2)
    expect(emptyHistory[1]?.role).toBe('user')

    const multiTurn = buildSimulatedLearnerMessages({
      profile: 'vague-hesitant-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      history: [
        { role: 'assistant', content: 'Hey, ready to sync?' },
        { role: 'user', content: 'Hi Alex, things are slipping a bit.' },
        { role: 'assistant', content: 'What exact date are you proposing?' },
      ],
    })
    expect(multiTurn.map((m) => m.role)).toStrictEqual(['system', 'user', 'assistant', 'user'])

    const endingWithLearner = buildSimulatedLearnerMessages({
      profile: 'cooperative-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      history: [
        { role: 'assistant', content: 'Hey' },
        { role: 'user', content: 'Wait one sec' },
      ],
    })
    expect(endingWithLearner.at(-1)?.role).toBe('user')
  })
})

describe('sanitizeLearnerTurn', () => {
  it('strips markdown and emoji and throws when empty', () => {
    expect(sanitizeLearnerTurn('  **Thursday afternoon** works for me! 👍  ')).toBe(
      'Thursday afternoon works for me!',
    )
    expect(() => sanitizeLearnerTurn('  👍   ')).toThrow(
      'simulated learner produced an empty utterance after plain-text filtering',
    )
  })
})

describe('createSimulatedLearner', () => {
  it('streams chunks, sanitizes output, and surfaces provider outages cleanly', async () => {
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'openrouter/anthropic/claude-haiku-5.5',
      async *complete(request) {
        expect(request.provider).toBe('simulated-user')
        expect(request.metadata).toStrictEqual({
          taskId: 'task-1',
          profile: 'cooperative-b2',
          turnIndex: '0',
          seed: '101',
        })
        yield { text: 'Could we move ', done: false }
        yield { text: 'the review to **Thursday**?', done: true }
      },
    }

    const learner = createSimulatedLearner({
      provider,
      taskId: 'task-1',
      profile: 'cooperative-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      seed: 101,
    })

    await expect(
      learner.next([{ role: 'assistant', content: 'Hi, how is the report going?' }], 0),
    ).resolves.toBe('Could we move the review to Thursday?')
  })

  it('wraps non-outage provider errors as ProviderUnavailableError while preserving misses and aborts', async () => {
    const boomProvider: CompletionProvider = {
      kind: 'live',
      label: 'haiku',
      complete() {
        throw new Error('upstream 502')
      },
    }
    const learner = createSimulatedLearner({
      provider: boomProvider,
      taskId: 'task-1',
      profile: 'vague-hesitant-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      seed: 102,
    })
    await expect(learner.next([], 1)).rejects.toBeInstanceOf(ProviderUnavailableError)

    const missProvider: CompletionProvider = {
      kind: 'canned',
      label: 'canned',
      complete(req) {
        throw new CannedProviderMissError(req, 'a'.repeat(64))
      },
    }
    const cannedLearner = createSimulatedLearner({
      provider: missProvider,
      taskId: 'task-1',
      profile: 'vague-hesitant-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      seed: 102,
    })
    await expect(cannedLearner.next([], 0)).rejects.toBeInstanceOf(CannedProviderMissError)

    const controller = new AbortController()
    controller.abort()
    const abortLearner = createSimulatedLearner({
      provider: boomProvider,
      taskId: 'task-1',
      profile: 'vague-hesitant-b2',
      scenario,
      locale: 'en',
      personaDisplayName: 'Alex',
      personaRole: 'Engineering Manager',
      seed: 102,
      signal: controller.signal,
    })
    await expect(abortLearner.next([], 0)).rejects.toThrow('upstream 502')
  })
})

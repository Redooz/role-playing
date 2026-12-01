import { FakeClock } from '@rp/shared'
import { SessionClosedError, type SessionEvent, type TextModelChunk } from '@rp/session-core'
import { describe, expect, it, vi } from 'vitest'
import type { CompletionProvider } from './canned-provider.js'
import { resolveSessionPrompts } from './session-prompt.js'
import type { SimulatedTurnMessage } from './simulated-user.js'
import { sessionTask } from './session.fixtures.js'
import {
  computeSinglePersonaDiagnostics,
  consumeSessionEvents,
  createSessionClock,
  createSessionWaitState,
  drainPostLoopDirector,
  resolveMaxDirectorTurns,
  runScriptedTurnLoop,
  runSimulatedTurnLoop,
  sendScriptedTurnSafely,
  spyGreetingMessagesModel,
  waitForPostLoopDirector,
} from './session-v1-loop.js'

function textProvider(reply: string): CompletionProvider {
  return {
    kind: 'canned',
    label: 'sim-user-provider',
    async *complete(): AsyncIterable<TextModelChunk> {
      yield { text: reply, done: true }
    },
  }
}

describe('createSessionClock & createSessionWaitState', () => {
  it('anchors simulated clock at wallNow start and forwards sleep/advance', async () => {
    const base = new FakeClock(42)
    expect(createSessionClock(false, base, () => 999)).toBe(base)

    let wall = 5_000
    const wallClock = createSessionClock(true, base, () => wall)
    expect(wallClock.now()).toBe(0)
    wall = 5_120
    expect(wallClock.now()).toBe(120)
    wall = 4_900
    expect(wallClock.now()).toBe(0)

    wallClock.advance(25)
    expect(base.now()).toBe(67)
    await expect(wallClock.sleep(-5)).resolves.toBeUndefined()
  })

  it('wakes turn and director waiters cleanly on outcomes, close, and consumer completion', async () => {
    const state = createSessionWaitState()
    expect(state.isClosedNaturally()).toBe(false)

    const turnWait = state.waitForSettledTurns(2)
    state.markTurnSettled()
    state.markTurnSettled()
    await expect(turnWait).resolves.toBeUndefined()

    const directorWait = state.waitForDirectorOutcomes(1)
    state.markDirectorOutcome()
    await expect(directorWait).resolves.toBeUndefined()

    const closeWait = state.waitForDirectorOutcomes(5)
    state.markClosedNaturally()
    expect(state.isClosedNaturally()).toBe(true)
    await expect(closeWait).resolves.toBeUndefined()

    const state2 = createSessionWaitState()
    const consumerWait = state2.waitForSettledTurns(3)
    state2.markConsumerDone()
    await expect(consumerWait).resolves.toBeUndefined()
  })
})

describe('spyGreetingMessagesModel & waitForPostLoopDirector', () => {
  it('captures only the first request wire messages and delegates dispose', async () => {
    const disposed = vi.fn()
    const spy = spyGreetingMessagesModel({
      kind: 'live',
      label: 'm',
      async *complete(req) {
        yield { text: req.messages[0]?.content ?? '', done: true }
      },
      dispose: disposed,
    })

    for await (const _chunk of spy.model.complete({
      messages: [{ role: 'system', content: 'Bucket A' }],
    })) {
      void _chunk
    }
    for await (const _chunk of spy.model.complete({
      messages: [{ role: 'system', content: 'Bucket B' }],
    })) {
      void _chunk
    }

    expect(spy.captured()).toStrictEqual([{ role: 'system', content: 'Bucket A' }])
    spy.model.dispose?.()
    expect(disposed).toHaveBeenCalledTimes(1)
  })

  it('resolves waitForPostLoopDirector on abort or timeout and detaches listeners', async () => {
    const ac = new AbortController()
    const pending = new Promise<void>(() => {})
    const wait = waitForPostLoopDirector(5_000, pending, () => pending, ac.signal)
    ac.abort()
    await expect(wait).resolves.toBeUndefined()

    const alreadyAborted = new AbortController()
    alreadyAborted.abort()
    await expect(
      waitForPostLoopDirector(5_000, pending, () => pending, alreadyAborted.signal),
    ).resolves.toBeUndefined()

    await expect(
      waitForPostLoopDirector(1, pending, () => pending, undefined),
    ).resolves.toBeUndefined()
  })
})

describe('runSimulatedTurnLoop & computeSinglePersonaDiagnostics', () => {
  it('stops on SessionClosedError when naturally closed and computes Bucket A diagnostics', async () => {
    const baseTask = sessionTask()
    const simTask = {
      ...baseTask,
      session: {
        ...baseTask.session!,
        simulatedUser: {
          profile: 'cooperative-b2' as const,
          model: 'canned-user',
          seed: 7,
          maxTurns: 2,
        },
      },
    }
    const promptMeta = resolveSessionPrompts(simTask, '2026-11-30', 'persona', 'harmony')[0]!
    let closed = false
    const learnerAc = new AbortController()

    const committed = await runSimulatedTurnLoop({
      task: simTask,
      promptMeta,
      provider: textProvider('I can share the report breakdown.'),
      learnerAbortSignal: learnerAc.signal,
      driver: {
        async send() {
          closed = true
          throw new SessionClosedError()
        },
      },
      learnerHistory: [],
      isClosedNaturally: () => closed,
      waitForSettledTurns: async () => {},
    })
    expect(committed).toBe(0)

    const diag = computeSinglePersonaDiagnostics({
      task: simTask,
      promptMeta,
      capturedGreetingMessages: promptMeta.prompt.systemMessages.greeting,
      records: [],
    })
    expect(diag.bucketAIsolated).toBe(true)

    expect(resolveMaxDirectorTurns(simTask)).toBe(2)
    expect(resolveMaxDirectorTurns(baseTask)).toBe(baseTask.session?.scriptedUserTurns?.length ?? 8)

    await expect(
      sendScriptedTurnSafely(
        {
          async send() {
            throw new SessionClosedError()
          },
        },
        'hi',
        () => true,
      ),
    ).resolves.toBe(false)

    await expect(
      sendScriptedTurnSafely(
        {
          async send() {
            throw new SessionClosedError()
          },
        },
        'hi',
        () => false,
      ),
    ).rejects.toThrow(SessionClosedError)

    await expect(sendScriptedTurnSafely({ async send() {} }, 'hi', () => true)).resolves.toBe(false)

    const history: SimulatedTurnMessage[] = []
    const recorded: SessionEvent[] = []
    const waitState = createSessionWaitState()
    async function* fakeEvents(): AsyncIterable<SessionEvent> {
      yield { type: 'user.utterance.committed', payload: { text: 'u1' } } as SessionEvent
      yield { type: 'persona.response.committed', payload: { text: 'a1' } } as SessionEvent
      yield {
        type: 'persona.response.cancelled',
        payload: { grantId: 'g1', reason: 'timeout' },
      } as SessionEvent
      yield {
        type: 'director.decision',
        payload: { phase: 'wrap_up', cue: 'wrap_up', closure: 'none', latencyMs: 1, modelId: 'm' },
      } as SessionEvent
    }
    await consumeSessionEvents(fakeEvents(), (e) => recorded.push(e), history, waitState)
    expect(recorded).toHaveLength(4)
    expect(history).toStrictEqual([
      { role: 'user', content: 'u1' },
      { role: 'assistant', content: 'a1' },
    ])

    await expect(
      drainPostLoopDirector({
        closedNaturally: true,
        hasDirector: true,
        committedLearnerTurns: 1,
        completedPromise: Promise.resolve(),
        deadlineMs: undefined,
        waitState,
        signal: undefined,
      }),
    ).resolves.toBeUndefined()

    const twoTurnTask = {
      ...baseTask,
      session: { ...baseTask.session!, scriptedUserTurns: ['First', 'Second'] },
    }
    let closedAfterOne = false
    const sentTurns: string[] = []
    await expect(
      runScriptedTurnLoop({
        task: twoTurnTask,
        driver: {
          async send(turn) {
            sentTurns.push(turn)
            closedAfterOne = true
          },
        },
        contexts: [],
        shadowRecords: [],
        signal: undefined,
        isClosedNaturally: () => closedAfterOne,
      }),
    ).resolves.toBe(1)
    expect(sentTurns).toStrictEqual(['First'])
  })
})

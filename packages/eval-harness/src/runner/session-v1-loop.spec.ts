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

    const stateCancelled = createSessionWaitState()
    expect(stateCancelled.hasCancelledResponse()).toBe(false)
    const cancelTurnWait = stateCancelled.waitForSettledTurns(1)
    const cancelDirWait = stateCancelled.waitForDirectorOutcomes(1)
    stateCancelled.markResponseCancelled()
    expect(stateCancelled.hasCancelledResponse()).toBe(true)
    await expect(cancelTurnWait).resolves.toBeUndefined()
    await expect(cancelDirWait).resolves.toBeUndefined()

    const stateAborted = createSessionWaitState()
    const abortTurnWait = stateAborted.waitForSettledTurns(2)
    const abortDirWait = stateAborted.waitForDirectorOutcomes(2)
    stateAborted.markAborted()
    await expect(abortTurnWait).resolves.toBeUndefined()
    await expect(abortDirWait).resolves.toBeUndefined()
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
    let cancelCallbackCount = 0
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
    await consumeSessionEvents(
      fakeEvents(),
      (e) => recorded.push(e),
      history,
      waitState,
      () => {
        cancelCallbackCount += 1
      },
    )
    expect(recorded).toHaveLength(4)
    expect(cancelCallbackCount).toBe(1)
    expect(waitState.hasCancelledResponse()).toBe(true)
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

    await expect(
      drainPostLoopDirector({
        closedNaturally: false,
        hasCancelledResponse: true,
        hasDirector: true,
        committedLearnerTurns: 1,
        completedPromise: new Promise<void>(() => {}),
        deadlineMs: 5_000,
        waitState,
        signal: undefined,
      }),
    ).resolves.toBeUndefined()

    // drainPostLoopDirector honors deadlineMs > 2500 (uses fake timers)
    vi.useFakeTimers()
    try {
      const slowWaitState = createSessionWaitState()
      let drainDone = false
      const drainPromise = drainPostLoopDirector({
        closedNaturally: false,
        hasCancelledResponse: false,
        hasDirector: true,
        committedLearnerTurns: 1,
        completedPromise: new Promise<void>(() => {}),
        deadlineMs: 4_000,
        waitState: slowWaitState,
        signal: undefined,
      }).then(() => {
        drainDone = true
      })
      await vi.advanceTimersByTimeAsync(2_600)
      expect(drainDone).toBe(false)
      await vi.advanceTimersByTimeAsync(1_600)
      await drainPromise
      expect(drainDone).toBe(true)
    } finally {
      vi.useRealTimers()
    }

    // runSimulatedTurnLoop combines trialSeed with simulated.seed via XOR and stops cleanly on cancelled response
    const observedSeeds: string[] = []
    let sendCalls = 0
    const xorCommitted = await runSimulatedTurnLoop({
      task: simTask,
      promptMeta,
      provider: {
        kind: 'canned',
        label: 'sim-seed-probe',
        async *complete(req) {
          observedSeeds.push(req.metadata?.['seed'] ?? '')
          yield { text: 'Friday noon works.', done: true }
        },
      },
      trialSeed: 42,
      learnerAbortSignal: new AbortController().signal,
      driver: {
        async send() {
          sendCalls += 1
        },
      },
      learnerHistory: [],
      isClosedNaturally: () => false,
      hasCancelledResponse: () => sendCalls > 0,
      waitForSettledTurns: async () => {},
    })
    expect(xorCommitted).toBe(1)
    expect(observedSeeds).toStrictEqual([String((42 ^ 7) >>> 0)])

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

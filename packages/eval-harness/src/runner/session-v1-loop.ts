import type { Clock } from '@rp/shared'
import { personaById, personaVariant } from '@rp/persona-kit'
import { scenarioById, scenarioVariant } from '@rp/scenario-kit'
import type { RoutingContext } from '@rp/routing-policy'
import {
  SessionClosedError,
  type SessionEvent,
  type TextModelChunk,
  type TextModelCompleteOptions,
  type TextModelMessage,
  type TextModelPort,
  type TextModelRequest,
  type TranscriptRecord,
} from '@rp/session-core'
import type { TaskEntry } from '../tasks/schema.js'
import type { CompletionProvider } from './canned-provider.js'
import { runDeterministicRoutingReplay } from './routing.js'
import { SessionTaskError, type SessionPersonaPrompt } from './session-prompt.js'
import { runShadowArms, type ShadowRecord } from './shadow.js'
import type { JevRoutingJudge } from '../jev/routing.js'
import { createSimulatedLearner, type SimulatedTurnMessage } from './simulated-user.js'
import {
  checkBucketAIsolation,
  computeTrialV1Metrics,
  type TrialV1Diagnostics,
} from './v1-invariants.js'

/**
 * V1 simulated-learner turn loop and greeting/Director telemetry helpers for
 * `runSessionTask`. Kept as a focused sibling module to hold `session-runner.ts`
 * concise and modular.
 */

export interface SessionWaitState {
  isClosedNaturally(): boolean
  hasCancelledResponse(): boolean
  markTurnSettled(): void
  markResponseCancelled(): void
  markDirectorOutcome(): void
  markClosedNaturally(): void
  markAborted(): void
  markConsumerDone(): void
  waitForSettledTurns(target: number): Promise<void>
  waitForDirectorOutcomes(target: number): Promise<void>
}

/** Track turn settlement, async Director outcomes, and natural/consumer shutdown signals. */
export function createSessionWaitState(): SessionWaitState {
  let closedNaturally = false
  let responseCancelled = false
  let aborted = false
  let settledTurns = 0
  let directorOutcomes = 0
  let consumerDone = false
  let notifyTurnSettled: (() => void) | undefined
  let notifyDirectorSettled: (() => void) | undefined

  const wakeTurns = (): void => {
    notifyTurnSettled?.()
    notifyTurnSettled = undefined
  }

  const wakeDirector = (): void => {
    notifyDirectorSettled?.()
    notifyDirectorSettled = undefined
  }

  return {
    isClosedNaturally: () => closedNaturally,
    hasCancelledResponse: () => responseCancelled,
    markTurnSettled: () => {
      settledTurns += 1
      wakeTurns()
    },
    markResponseCancelled: () => {
      responseCancelled = true
      settledTurns += 1
      wakeTurns()
      wakeDirector()
    },
    markDirectorOutcome: () => {
      directorOutcomes += 1
      wakeDirector()
    },
    markClosedNaturally: () => {
      closedNaturally = true
      wakeTurns()
      wakeDirector()
    },
    markAborted: () => {
      aborted = true
      wakeTurns()
      wakeDirector()
    },
    markConsumerDone: () => {
      consumerDone = true
      wakeTurns()
      wakeDirector()
    },
    waitForSettledTurns: async (target: number): Promise<void> => {
      while (settledTurns < target && !consumerDone && !aborted) {
        await new Promise<void>((resolve) => {
          notifyTurnSettled = resolve
        })
      }
    },
    waitForDirectorOutcomes: async (target: number): Promise<void> => {
      while (
        directorOutcomes < target &&
        !closedNaturally &&
        !responseCancelled &&
        !consumerDone &&
        !aborted
      ) {
        await new Promise<void>((resolve) => {
          notifyDirectorSettled = resolve
        })
      }
    },
  }
}

/** Wall-anchored session clock for simulated trials or deterministic clock for scripted ones. */
export function createSessionClock(
  useWallClock: boolean,
  baseClock: Clock,
  wallNow: () => number,
): Clock {
  if (!useWallClock) return baseClock
  const startWallMs = wallNow()
  return {
    now: () => Math.max(0, wallNow() - startWallMs),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))),
    advance: (ms) => baseClock.advance(ms),
  }
}

/** Resolve the Director turn cap from a simulated task or scripted fallback. */
export function resolveMaxDirectorTurns(task: TaskEntry): number {
  return (
    task.session?.simulatedUser?.maxTurns ??
    Math.max(1, task.session?.scriptedUserTurns?.length ?? 8)
  )
}

/** Forward driver events to the recorder, learner history, and wait-state signals. */
export async function consumeSessionEvents(
  events: AsyncIterable<SessionEvent>,
  onRecord: (event: SessionEvent) => void,
  learnerHistory: SimulatedTurnMessage[],
  waitState: SessionWaitState,
  onResponseCancelled?: () => void,
): Promise<void> {
  try {
    for await (const event of events) {
      onRecord(event)
      if (event.type === 'user.utterance.committed') {
        learnerHistory.push({ role: 'user', content: event.payload.text })
      } else if (event.type === 'persona.response.committed') {
        learnerHistory.push({ role: 'assistant', content: event.payload.text })
        waitState.markTurnSettled()
      } else if (event.type === 'persona.response.cancelled') {
        waitState.markResponseCancelled()
        onResponseCancelled?.()
      } else if (event.type === 'director.decision' || event.type === 'director.fallback') {
        waitState.markDirectorOutcome()
      }
    }
  } finally {
    waitState.markConsumerDone()
  }
}

/** Send one scripted user turn unless natural closure has already completed the session. */
export async function sendScriptedTurnSafely(
  driver: { send(text: string): Promise<void> },
  turn: string,
  isClosedNaturally: () => boolean,
): Promise<boolean> {
  if (isClosedNaturally()) return false
  try {
    await driver.send(turn)
    return true
  } catch (error) {
    if (error instanceof SessionClosedError && isClosedNaturally()) return false
    throw error
  }
}

export interface RunScriptedTurnLoopOptions {
  readonly task: TaskEntry
  readonly driver: { send(text: string): Promise<void> }
  readonly contexts: readonly RoutingContext[]
  readonly shadow?: {
    readonly judge: JevRoutingJudge
    readonly seed: number
    readonly deadlineMs?: number
  }
  readonly shadowRecords: ShadowRecord[]
  readonly signal: AbortSignal | undefined
  readonly isClosedNaturally: () => boolean
  readonly hasCancelledResponse?: () => boolean
}

/** Run scripted learner turns until exhausted, closed, or cancelled, collecting optional shadow arms. */
export async function runScriptedTurnLoop(options: RunScriptedTurnLoopOptions): Promise<number> {
  const hasCancelledResponse = options.hasCancelledResponse ?? (() => false)
  let committedLearnerTurns = 0
  for (const turn of options.task.session!.scriptedUserTurns ?? []) {
    if (options.signal?.aborted) throw new Error('session run was aborted')
    if (hasCancelledResponse()) break
    const sent = await sendScriptedTurnSafely(options.driver, turn, options.isClosedNaturally)
    if (!sent) break
    committedLearnerTurns += 1
    if (options.shadow !== undefined) {
      const context = options.contexts.at(-1)
      if (context === undefined) {
        throw new SessionTaskError(`task ${options.task.id} produced no routing context for shadow`)
      }
      const liveDecision = runDeterministicRoutingReplay(
        context,
        'persona_requests',
        options.shadow.seed,
      ).decision
      const shadowRun = await runShadowArms(
        {
          taskId: options.task.id,
          context,
          liveDecision,
          seed: options.shadow.seed,
          deadlineMs: options.shadow.deadlineMs,
        },
        options.shadow.judge,
      )
      options.shadowRecords.push(...shadowRun.records)
    }
    if (hasCancelledResponse()) break
  }
  return committedLearnerTurns
}

/** Settle any in-flight post-loop async Director outcome within its bounded grace window. */
export async function drainPostLoopDirector(options: {
  readonly closedNaturally: boolean
  readonly hasCancelledResponse?: boolean
  readonly hasDirector: boolean
  readonly committedLearnerTurns: number
  readonly completedPromise: Promise<void> | undefined
  readonly deadlineMs: number | undefined
  readonly waitState: SessionWaitState
  readonly signal: AbortSignal | undefined
}): Promise<void> {
  if (
    options.closedNaturally ||
    options.hasCancelledResponse === true ||
    !options.hasDirector ||
    options.committedLearnerTurns <= 0 ||
    options.completedPromise === undefined
  ) {
    return
  }
  const settleMs = (options.deadlineMs ?? 2000) + 150
  await waitForPostLoopDirector(
    settleMs,
    options.completedPromise,
    async () => {
      await options.waitState.waitForDirectorOutcomes(options.committedLearnerTurns)
      // Let `already_closed` -> `onComplete()` resolve `driver.completed` before closing.
      await Promise.resolve()
    },
    options.signal,
  )
}

export interface GreetingSpyPort {
  readonly model: TextModelPort
  captured(): readonly TextModelMessage[] | undefined
}

/** Wrap a persona model to capture request #0 wire messages without mutating them. */
export function spyGreetingMessagesModel(inner: TextModelPort): GreetingSpyPort {
  let capturedGreetingMessages: readonly TextModelMessage[] | undefined
  return {
    model: {
      kind: inner.kind,
      label: inner.label,
      complete(
        request: TextModelRequest,
        completeOptions?: TextModelCompleteOptions,
      ): AsyncIterable<TextModelChunk> {
        if (capturedGreetingMessages === undefined) {
          capturedGreetingMessages = request.messages.map((message) => ({
            role: message.role,
            content: message.content,
          }))
        }
        return inner.complete(request, completeOptions)
      },
      dispose() {
        return inner.dispose?.()
      },
    },
    captured: () => capturedGreetingMessages,
  }
}

export interface RunSimulatedTurnLoopOptions {
  readonly task: TaskEntry
  readonly promptMeta: SessionPersonaPrompt
  readonly provider: CompletionProvider
  readonly trialSeed?: number
  readonly learnerAbortSignal: AbortSignal
  readonly outerSignal?: AbortSignal
  readonly driver: {
    send(text: string): Promise<void>
    readonly completed?: Promise<void>
  }
  readonly learnerHistory: readonly SimulatedTurnMessage[]
  readonly isClosedNaturally: () => boolean
  readonly hasCancelledResponse?: () => boolean
  readonly waitForSettledTurns: (target: number) => Promise<void>
}

/** Run simulated learner turns until natural closure, cancellation, or `maxTurns`, returning committed turns. */
export async function runSimulatedTurnLoop(options: RunSimulatedTurnLoopOptions): Promise<number> {
  const { task, promptMeta, outerSignal, driver, isClosedNaturally, waitForSettledTurns } = options
  const hasCancelledResponse = options.hasCancelledResponse ?? (() => false)
  const simulated = task.session!.simulatedUser!
  const scenario = scenarioById(task.session!.scenarioId)
  const persona = personaById(promptMeta.personaId)
  const personaCopy = personaVariant(persona, promptMeta.locale)

  const learner = createSimulatedLearner({
    provider: options.provider,
    taskId: task.id,
    profile: simulated.profile,
    scenario,
    locale: promptMeta.locale,
    personaDisplayName: personaCopy.displayName,
    personaRole: persona.role,
    seed:
      options.trialSeed === undefined ? simulated.seed : (options.trialSeed ^ simulated.seed) >>> 0,
    signal: options.learnerAbortSignal,
  })

  const isOuterAborted = (): boolean => outerSignal?.aborted === true
  let committedLearnerTurns = 0
  for (let turn = 0; turn < simulated.maxTurns; turn += 1) {
    if (isOuterAborted()) throw new Error('session run was aborted')
    if (isClosedNaturally() || hasCancelledResponse()) break

    const turnResult = await Promise.race([
      learner.next(options.learnerHistory, turn).then(
        (utterance) => ({ kind: 'utterance' as const, utterance }),
        (error: unknown) => ({ kind: 'error' as const, error }),
      ),
      ...(driver.completed === undefined
        ? []
        : [driver.completed.then(() => ({ kind: 'closed' as const }))]),
    ])
    if (turnResult.kind === 'closed') break
    if (turnResult.kind === 'error') {
      if ((isClosedNaturally() || hasCancelledResponse()) && !isOuterAborted()) break
      throw turnResult.error
    }

    if (isOuterAborted()) throw new Error('session run was aborted')
    if (isClosedNaturally() || hasCancelledResponse()) break

    try {
      await driver.send(turnResult.utterance)
    } catch (error) {
      if (error instanceof SessionClosedError && isClosedNaturally()) break
      throw error
    }
    committedLearnerTurns += 1
    await waitForSettledTurns(committedLearnerTurns + 1)
    if (isOuterAborted()) throw new Error('session run was aborted')
    if (hasCancelledResponse()) break
  }

  return committedLearnerTurns
}

/** Wait up to `settleMs` for the final async Director outcome or natural closure. */
export async function waitForPostLoopDirector(
  settleMs: number,
  completed: Promise<void>,
  waitSettled: () => Promise<void>,
  signal: AbortSignal | undefined,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  let onAbort: (() => void) | undefined
  try {
    await Promise.race([
      completed,
      waitSettled(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, settleMs)
      }),
      ...(signal === undefined
        ? []
        : [
            new Promise<void>((resolve) => {
              if (signal.aborted) resolve()
              else {
                onAbort = () => resolve()
                signal.addEventListener('abort', onAbort, { once: true })
              }
            }),
          ]),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort)
  }
}

/** Compute V1 opening/Bucket-A/Director code diagnostics for a single-persona session. */
export function computeSinglePersonaDiagnostics(input: {
  readonly task: TaskEntry
  readonly promptMeta: SessionPersonaPrompt
  readonly capturedGreetingMessages: readonly TextModelMessage[] | undefined
  readonly records: readonly TranscriptRecord[]
}): TrialV1Diagnostics {
  const { task, promptMeta, capturedGreetingMessages, records } = input
  const session = task.session!
  const scenario = scenarioById(session.scenarioId)
  const scenarioCopy = scenarioVariant(scenario, promptMeta.locale)
  const forbiddenPhaseFragments = (scenarioCopy.phases ?? []).flatMap((phase) => [
    phase.resistance,
    phase.exitSignal,
  ])
  const bucketAIsolation = checkBucketAIsolation({
    capturedGreetingMessages,
    expectedGreetingMessages: promptMeta.prompt.systemMessages.greeting,
    sessionPackText: promptMeta.prompt.sessionPack,
    greetingPackText: promptMeta.prompt.greetingPack,
    forbiddenPhaseFragments,
  })
  return computeTrialV1Metrics({
    scenarioId: session.scenarioId,
    records,
    bucketAIsolation,
  })
}

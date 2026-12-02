import { MemoryTranscriptSink, hashValue, type Clock } from '@rp/shared'
import type { PromptStyle } from '@rp/persona-kit'
import type { RoutingContext } from '@rp/routing-policy'
import {
  TRANSCRIPT_SCHEMA_VERSION,
  createTextSessionDriver,
  expectedContentClass,
  normalizedTranscriptJsonl,
  type EventPayloadFor,
  type SessionDirectorContext,
  type SessionDirectorPhase,
  type SessionDirectorPort,
  type SessionEventName,
  type SessionTurnStage,
  type TranscriptRecord,
} from '@rp/session-core'
import type { TaskEntry } from '../tasks/schema.js'
import type { JevRoutingJudge } from '../jev/routing.js'
import type { CompletionProvider } from './canned-provider.js'
import { ProviderUnavailableError } from './canned-provider.js'
import { HarnessConfigError } from './errors.js'
import { summarizeShadowRecords, type ShadowRecord, type ShadowSummary } from './shadow.js'
import type { SimulatedTurnMessage } from './simulated-user.js'
import {
  SESSION_PERSONA_MODEL,
  SESSION_PERSONA_PROVIDER,
  buildSessionCannedEntries,
} from './session-canned.js'
import {
  computeSinglePersonaDiagnostics,
  consumeSessionEvents,
  createSessionClock,
  createSessionWaitState,
  drainPostLoopDirector,
  resolveMaxDirectorTurns,
  runScriptedTurnLoop,
  runSimulatedTurnLoop,
  spyGreetingMessagesModel,
} from './session-v1-loop.js'
import { createCompletionProviderTextModel } from './text-model.adapter.js'
import type { TrialV1Diagnostics } from './v1-invariants.js'
import {
  SessionTaskError,
  resolveSessionPrompts,
  type SessionPromptMode,
} from './session-prompt.js'
import { createMultiPersonaDriver, withPlainText, type SessionPolicyId } from './session-driver.js'

export {
  GENERIC_PROMPT_TEMPLATE_VERSION,
  SESSION_PROMPT_TEMPLATE_VERSION,
  SESSION_PROMPT_TEMPLATE_VERSIONS,
  SessionTaskError,
  resolveSessionPrompt,
  resolveSessionPrompts,
  type SessionPersonaPrompt,
  type SessionPromptContext,
  type SessionPromptMode,
} from './session-prompt.js'
export { SESSION_PERSONA_MODEL, SESSION_PERSONA_PROVIDER, buildSessionCannedEntries }
export type { SessionPolicyId } from './session-driver.js'

/**
 * Live session runner (M2 D7).
 *
 * Drives the real `SessionDriver` with the persona prompt and a deterministic
 * scripted learner, then captures the emitted events as a transcript. It does
 * not import a provider SDK: the provider arrives through the trial's
 * `CompletionProvider`, which the composition root (CLI) or the canned bundle
 * supplies.
 *
 * The plain-text policy is applied here as a `TextModelPort` decorator using
 * the pure filter from `@rp/shared`, so the harness does not depend on
 * `@rp/pipeline`.
 */

/** A response was empty after filtering: a policy violation, not an outage. */
export class PlainTextPolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlainTextPolicyError'
  }
}

export interface SessionShadowOptions {
  readonly judge: JevRoutingJudge
  readonly seed: number
  readonly deadlineMs?: number
}

export interface SessionDirectorWiring {
  readonly director: SessionDirectorPort<unknown>
  readonly phases: readonly SessionDirectorPhase[]
  readonly buildInput: (context: SessionDirectorContext) => unknown
  readonly renderCue: (stage: SessionTurnStage) => string
  readonly deadlineMs?: number
}

export interface RunSessionTaskOptions {
  readonly runId: string
  readonly executionId: string
  readonly task: TaskEntry
  readonly clock: Clock
  readonly provider: CompletionProvider
  readonly wallNow: () => number
  /** Pinned `YYYY-MM-DD`; never read from the clock. */
  readonly currentDate: string
  /** `persona` (candidate) or `generic` (M1-style baseline). */
  readonly promptMode?: SessionPromptMode
  /** Prompt family; defaults to the pinned Groq Harmony style. */
  readonly promptStyle?: PromptStyle
  /** Live control arm or the fixed-rotation baseline. Defaults to det-persona. */
  readonly policy?: SessionPolicyId
  /** Optional V1 async phase Director wiring for single-persona sessions. */
  readonly director?: SessionDirectorWiring
  /** Separate per-trial learner provider for `task.session.simulatedUser`. */
  readonly simulatedUserProvider?: CompletionProvider
  /** Trial-derived seed forwarded to simulated learner metadata. */
  readonly trialSeed?: number
  /** Eval-only shadow arms; never changes a session event. */
  readonly shadow?: SessionShadowOptions
  readonly signal?: AbortSignal
}

export interface SessionPersonaPromptHash {
  readonly personaId: string
  readonly promptVersion: string
  readonly promptHash: string
}

export interface SessionRunResult {
  readonly records: readonly TranscriptRecord[]
  readonly jsonl: string
  readonly promptVersion: string
  readonly promptHash: string
  /** One entry per persona; a single-persona task has exactly one. */
  readonly personaPrompts: readonly SessionPersonaPromptHash[]
  /** V1 code diagnostics recorded on single-persona sessions. */
  readonly v1Diagnostics?: TrialV1Diagnostics
  /** Eval-only shadow records; absent when shadow is disabled. */
  readonly shadow?: {
    readonly records: readonly ShadowRecord[]
    readonly summary: ShadowSummary
  }
}

/** Execute one session task end to end and return its transcript. */
export async function runSessionTask(options: RunSessionTaskOptions): Promise<SessionRunResult> {
  const { runId, executionId, task, clock, provider, wallNow, currentDate, signal } = options
  const prompts = resolveSessionPrompts(
    task,
    currentDate,
    options.promptMode ?? 'persona',
    options.promptStyle ?? 'harmony',
  )
  const locale = prompts[0]!.locale
  const simulated = task.session!.simulatedUser
  if (simulated !== undefined && prompts.length > 1) {
    throw new HarnessConfigError(`simulated-user session task ${task.id} supports only one persona`)
  }
  if (simulated !== undefined && options.simulatedUserProvider === undefined) {
    throw new HarnessConfigError(
      `simulated-user session task ${task.id} requires simulatedUserProvider`,
    )
  }
  if (
    (options.shadow !== undefined || options.policy === 'fixed-rotation') &&
    prompts.length === 1
  ) {
    throw new SessionTaskError(
      `task ${task.id} has one persona; a multi-persona policy or shadow requires two`,
    )
  }
  const contexts: RoutingContext[] = []

  const models = prompts.map((entry) =>
    withPlainText(
      createCompletionProviderTextModel({
        provider,
        providerName: SESSION_PERSONA_PROVIDER,
        model: SESSION_PERSONA_MODEL,
        metadata:
          prompts.length === 1
            ? { taskId: task.id }
            : { taskId: task.id, personaId: entry.personaId },
      }),
    ),
  )

  const greetingSpy = prompts.length === 1 ? spyGreetingMessagesModel(models[0]!) : undefined

  const activeClock = createSessionClock(simulated !== undefined, clock, wallNow)
  const directorWiring = options.director
  const maxDirectorTurns = resolveMaxDirectorTurns(task)

  const driver =
    prompts.length === 1
      ? createTextSessionDriver({
          sessionId: task.id,
          lang: task.lang,
          locale,
          personaId: task.session!.personaId,
          clockMode: simulated === undefined ? 'simulated' : 'wall',
          clock: activeClock,
          model: greetingSpy!.model,
          instructions: prompts[0]!.prompt.systemMessages.session,
          greetingInstructions: prompts[0]!.prompt.systemMessages.greeting,
          ...(directorWiring === undefined
            ? {}
            : {
                director: directorWiring.director,
                directorPhases: directorWiring.phases,
                buildDirectorInput: directorWiring.buildInput,
                renderTurnCue: directorWiring.renderCue,
                maxDirectorTurns,
              }),
        })
      : createMultiPersonaDriver({
          task,
          prompts,
          models,
          clock: activeClock,
          locale,
          policy: options.policy ?? 'det-persona',
          onContext: (context) => contexts.push(context),
        })

  const sink = new MemoryTranscriptSink<TranscriptRecord>()
  let seq = 0
  const append = <Name extends SessionEventName>(
    kind: Name,
    payload: EventPayloadFor<Name>,
  ): void => {
    sink.append({
      schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
      runId,
      executionId,
      seq,
      tSim: activeClock.now(),
      tWall: wallNow(),
      kind,
      payload,
      contentClass: expectedContentClass(kind),
    })
    seq += 1
  }

  const learnerHistory: SimulatedTurnMessage[] = []
  const waitState = createSessionWaitState()

  const completedPromise = 'completed' in driver ? driver.completed : undefined
  const learnerAbortController = new AbortController()
  const abortFromOuter = (): void => {
    learnerAbortController.abort()
    waitState.markAborted()
    void driver.interrupt().catch(() => {})
  }
  signal?.addEventListener('abort', abortFromOuter, { once: true })

  void completedPromise?.then(() => {
    waitState.markClosedNaturally()
    learnerAbortController.abort()
  })

  const consumer = consumeSessionEvents(
    driver.events,
    (event) => append(event.type, event.payload),
    learnerHistory,
    waitState,
    () => learnerAbortController.abort(),
  )

  const shadowRecords: ShadowRecord[] = []

  try {
    throwIfAborted(signal)
    await driver.start()
    await waitState.waitForSettledTurns(1)

    const committedLearnerTurns = waitState.hasCancelledResponse()
      ? 0
      : simulated !== undefined
        ? await runSimulatedTurnLoop({
            task,
            promptMeta: prompts[0]!,
            provider: options.simulatedUserProvider!,
            trialSeed: options.trialSeed,
            learnerAbortSignal: learnerAbortController.signal,
            outerSignal: signal,
            driver,
            learnerHistory,
            isClosedNaturally: waitState.isClosedNaturally,
            hasCancelledResponse: waitState.hasCancelledResponse,
            waitForSettledTurns: waitState.waitForSettledTurns,
          })
        : await runScriptedTurnLoop({
            task,
            driver,
            contexts,
            shadow: options.shadow,
            shadowRecords,
            signal,
            isClosedNaturally: waitState.isClosedNaturally,
            hasCancelledResponse: waitState.hasCancelledResponse,
          })

    await drainPostLoopDirector({
      closedNaturally: waitState.isClosedNaturally(),
      hasCancelledResponse: waitState.hasCancelledResponse(),
      hasDirector: directorWiring !== undefined,
      committedLearnerTurns,
      completedPromise,
      deadlineMs: directorWiring?.deadlineMs,
      waitState,
      signal,
    })
  } finally {
    signal?.removeEventListener('abort', abortFromOuter)
    await driver.close()
    await consumer
  }

  throwIfAborted(signal)

  const records = [...sink.records]
  for (const record of records) {
    if (record.kind !== 'persona.response.cancelled') continue
    const payload = record.payload as { readonly reason?: unknown; readonly detail?: unknown }
    throw new ProviderUnavailableError(
      `session ${task.id} ended a turn with "${String(payload.reason)}"${
        typeof payload.detail === 'string' ? `: ${payload.detail}` : ''
      }; a failed model call is never a pass`,
      provider.label,
    )
  }

  for (const record of records) {
    if (record.kind !== 'persona.response.committed') continue
    const text = (record.payload as { readonly text?: unknown }).text
    if (typeof text !== 'string' || text.length === 0) {
      throw new PlainTextPolicyError(
        `session ${task.id} produced an empty reply after plain-text filtering`,
      )
    }
  }

  const v1Diagnostics =
    greetingSpy !== undefined
      ? computeSinglePersonaDiagnostics({
          task,
          promptMeta: prompts[0]!,
          capturedGreetingMessages: greetingSpy.captured(),
          records,
        })
      : undefined

  return {
    records,
    jsonl: normalizedTranscriptJsonl(records),
    promptVersion: prompts[0]!.prompt.promptVersion,
    promptHash:
      prompts.length === 1
        ? prompts[0]!.prompt.promptHash
        : hashValue(prompts.map((entry) => entry.prompt.promptHash)),
    personaPrompts: prompts.map((entry) => ({
      personaId: entry.personaId,
      promptVersion: entry.prompt.promptVersion,
      promptHash: entry.prompt.promptHash,
    })),
    ...(v1Diagnostics === undefined ? {} : { v1Diagnostics }),
    ...(options.shadow === undefined
      ? {}
      : {
          shadow: {
            records: shadowRecords,
            summary: summarizeShadowRecords(task.id, task.lang, shadowRecords),
          },
        }),
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new Error('session run was aborted')
}

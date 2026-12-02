import type { Clock } from '@rp/shared'
import type {
  PersonaSession,
  PersonaTurnPolicy,
  SessionArbiterPort,
  TurnContextInput,
} from './arbiter-port.js'
import type {
  SessionDirectorContext,
  SessionDirectorPhase,
  SessionDirectorPort,
  SessionTurnStage,
} from './director-port.js'
import { DirectorCoordinator } from './director-coordinator.js'
import { AsyncEventQueue, DEFAULT_MAX_QUEUED_EVENTS } from './event-queue.js'
import { SessionClosedError, SessionDriverError } from './errors.js'
import {
  type ClockMode,
  type EventPayloadFor,
  type SessionEvent,
  type SessionEventName,
  type SessionLanguage,
  type TextModelUsage,
} from './events.js'
import { MultiPersonaSessionDriver } from './multi-persona-driver.js'
import type { TextModelChunk, TextModelMessage, TextModelPort } from './model-port.js'
import { MAX_ITERATOR_CLOSE_MS, describeModelError, settleWithin } from './stream-utils.js'

export { SessionClosedError, SessionDriverError } from './errors.js'
export { AsyncEventQueue } from './event-queue.js'

export interface CreateTextSessionDriverOptions<
  State = unknown,
  Context = unknown,
  DirectorInput = unknown,
> {
  readonly sessionId: string
  readonly lang: SessionLanguage
  readonly instructions?: readonly TextModelMessage[]
  readonly greetingInstructions?: readonly TextModelMessage[]
  readonly locale?: string
  readonly taskId?: string
  readonly clockMode?: ClockMode
  readonly clock: Clock
  readonly model?: TextModelPort
  readonly personaId?: string
  readonly grantTtlMs?: number
  readonly maxHistoryMessages?: number
  readonly maxQueuedEvents?: number
  readonly personas?: readonly PersonaSession[]
  readonly arbiter?: SessionArbiterPort<State, Context>
  readonly policy?: PersonaTurnPolicy<Context>
  readonly buildContext?: (input: TurnContextInput) => Context
  readonly seedSource?: () => number
  readonly requestWindowMs?: number
  readonly director?: SessionDirectorPort<DirectorInput>
  readonly directorPhases?: readonly SessionDirectorPhase[]
  readonly buildDirectorInput?: (context: SessionDirectorContext) => DirectorInput
  readonly renderTurnCue?: (stage: SessionTurnStage) => string
  readonly maxDirectorTurns?: number
}

export interface SessionDriver {
  readonly sessionId: string
  readonly events: AsyncIterable<SessionEvent>
  start(): Promise<void>
  send(text: string): Promise<void>
  interrupt(): Promise<void>
  close(): Promise<void>
  readonly completed?: Promise<void>
}

const DEFAULT_GRANT_TTL_MS = 60_000
const DEFAULT_MAX_HISTORY_MESSAGES = 200
const DEFAULT_PERSONA_ID = 'persona-1'

interface ActiveTurn {
  readonly turnId: string
  readonly grantId: string
  readonly expiresAtMs: number
  readonly greeting: boolean
  readonly controller: AbortController
  readonly done: Promise<void>
}

type TurnOutcome = 'committed' | 'interrupted' | 'timeout' | 'provider_failure'

export function createTextSessionDriver<
  State = unknown,
  Context = unknown,
  DirectorInput = unknown,
>(options: CreateTextSessionDriverOptions<State, Context, DirectorInput>): SessionDriver {
  return options.personas === undefined
    ? new TextSessionDriver<State, Context, DirectorInput>(options)
    : new MultiPersonaSessionDriver<State, Context, DirectorInput>(options)
}

class TextSessionDriver<
  State = unknown,
  Context = unknown,
  DirectorInput = unknown,
> implements SessionDriver {
  readonly sessionId: string
  readonly events: AsyncIterable<SessionEvent>

  readonly #queue: AsyncEventQueue<SessionEvent>
  readonly #clock: Clock
  readonly #model: TextModelPort
  readonly #lang: SessionLanguage
  readonly #locale: string | undefined
  readonly #instructions: readonly TextModelMessage[]
  readonly #greetingInstructions: readonly TextModelMessage[]
  readonly #personaId: string
  readonly #grantTtlMs: number
  readonly #maxHistoryMessages: number
  readonly #messages: TextModelMessage[] = []

  #closed = false
  #closing: Promise<void> | undefined
  #turnCounter = 0
  #learnerTurns = 0
  #active: ActiveTurn | undefined
  #greetingCommitted = false

  readonly #director: DirectorCoordinator<DirectorInput> | undefined
  readonly completed: Promise<void>
  #resolveCompleted: () => void = () => undefined

  constructor(options: CreateTextSessionDriverOptions<State, Context, DirectorInput>) {
    if (options.model === undefined) {
      throw new SessionDriverError('the single-persona path requires a model')
    }
    this.sessionId = options.sessionId
    this.#clock = options.clock
    this.#model = options.model
    this.#lang = options.lang
    this.#locale = options.locale
    this.#instructions = [...(options.instructions ?? [])]
    this.#greetingInstructions = [...(options.greetingInstructions ?? options.instructions ?? [])]
    this.#personaId = options.personaId ?? DEFAULT_PERSONA_ID
    this.#grantTtlMs = options.grantTtlMs ?? DEFAULT_GRANT_TTL_MS
    this.#maxHistoryMessages = options.maxHistoryMessages ?? DEFAULT_MAX_HISTORY_MESSAGES
    if (!Number.isInteger(this.#grantTtlMs) || this.#grantTtlMs < 1) {
      throw new SessionDriverError('grantTtlMs must be a positive integer')
    }
    if (!Number.isInteger(this.#maxHistoryMessages) || this.#maxHistoryMessages < 1) {
      throw new SessionDriverError('maxHistoryMessages must be a positive integer')
    }
    this.#queue = new AsyncEventQueue<SessionEvent>(
      options.maxQueuedEvents ?? DEFAULT_MAX_QUEUED_EVENTS,
    )
    this.events = this.#queue

    if (options.director === undefined) {
      this.#director = undefined
    } else {
      if ((options.directorPhases?.length ?? 0) === 0) {
        throw new SessionDriverError('a director requires at least one scenario phase')
      }
      if (options.buildDirectorInput === undefined || options.renderTurnCue === undefined) {
        throw new SessionDriverError('a director requires buildDirectorInput and renderTurnCue')
      }
      this.#director = new DirectorCoordinator<DirectorInput>({
        director: options.director,
        phases: [...(options.directorPhases ?? [])],
        buildInput: options.buildDirectorInput,
        renderCue: options.renderTurnCue,
        maxTurns: options.maxDirectorTurns ?? 8,
        clock: this.#clock,
        emit: (type, payload) => this.#emit(type, payload),
        onComplete: () => this.#completeNaturally(),
        isClosed: () => this.#closed,
      })
    }
    this.completed = new Promise<void>((resolve) => {
      this.#resolveCompleted = resolve
    })

    this.#emit('session.started', {
      sessionId: options.sessionId,
      clockMode: options.clockMode ?? 'simulated',
      lang: options.lang,
      ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
    })
  }

  async start(): Promise<void> {
    if (this.#closed) throw new SessionClosedError()
    if (this.#messages.length > 0 || this.#turnCounter > 0) {
      throw new SessionDriverError('start() only opens an empty session')
    }

    if (this.#active !== undefined) await this.interrupt()
    if (this.#closed) throw new SessionClosedError()

    await this.#openTurn(true)
  }

  async send(text: string): Promise<void> {
    if (this.#closed) throw new SessionClosedError()
    if (text.trim() === '') throw new SessionDriverError('an utterance must not be empty')

    if (this.#active !== undefined) await this.interrupt()
    if (this.#closed) throw new SessionClosedError()

    this.#director?.dropStale()

    this.#emit('user.utterance.committed', { text })
    this.#appendMessage({ role: 'user', content: text })

    await this.#openTurn(false)
  }

  async #openTurn(greeting: boolean): Promise<void> {
    this.#turnCounter += 1
    const turnId = `${this.sessionId}-turn-${this.#turnCounter}`
    const grantId = `${this.sessionId}-grant-${this.#turnCounter}`
    const expiresAtMs = this.#clock.now() + this.#grantTtlMs

    this.#emit('turn.opened', { turnId })
    this.#emit('turn.granted', {
      grant: {
        turnId,
        grantId,
        personaId: this.#personaId,
        expiresAt: new Date(expiresAtMs).toISOString(),
      },
    })

    await this.#runTurn({ turnId, grantId, expiresAtMs, greeting })
  }

  async interrupt(): Promise<void> {
    const active = this.#active
    if (active === undefined) return
    active.controller.abort()
    await active.done
  }

  async close(): Promise<void> {
    if (this.#closing !== undefined) return this.#closing
    this.#closed = true
    this.#director?.stop()
    this.#closing = (async () => {
      await this.interrupt()
      this.#emit('session.completed', {})
      this.#queue.close()
      this.#resolveCompleted()
    })()
    return this.#closing
  }

  #emit<Name extends SessionEventName>(type: Name, payload: EventPayloadFor<Name>): void {
    this.#queue.push({ type, payload } as SessionEvent)
  }

  #appendMessage(message: TextModelMessage): void {
    this.#messages.push(message)
    const overflow = this.#messages.length - this.#maxHistoryMessages
    if (overflow <= 0) return

    const protectedCount = this.#greetingCommitted ? 1 : 0
    this.#messages.splice(protectedCount, overflow)

    while (this.#messages[protectedCount]?.role === 'assistant') {
      this.#messages.splice(protectedCount, 1)
    }
  }

  async #runTurn(turn: {
    turnId: string
    grantId: string
    expiresAtMs: number
    greeting: boolean
  }): Promise<void> {
    const controller = new AbortController()
    let resolveDone: () => void = () => undefined
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })

    this.#active = { ...turn, controller, done }
    try {
      await this.#streamResponse(turn, controller)
    } finally {
      this.#active = undefined
      resolveDone()
    }
  }

  async #streamResponse(
    turn: {
      readonly turnId: string
      readonly grantId: string
      readonly expiresAtMs: number
      readonly greeting: boolean
    },
    controller: AbortController,
  ): Promise<void> {
    this.#emit('persona.response.started', { grantId: turn.grantId })

    let text = ''
    let sequence = 0
    let sawDone = false
    let usage: TextModelUsage | undefined
    let outcome: TurnOutcome = 'committed'
    let failureDetail: string | undefined
    let iterator: AsyncIterator<TextModelChunk> | undefined
    let deadlineTimer: NodeJS.Timeout | undefined

    try {
      iterator = this.#model
        .complete(
          {
            messages: [
              ...(turn.greeting ? this.#greetingInstructions : this.#instructions),
              ...(turn.greeting ? [] : this.#stageMessages()),
              ...this.#messages,
            ],
            metadata: {
              lang: this.#lang,
              ...(this.#locale === undefined ? {} : { locale: this.#locale }),
            },
            requestId: turn.turnId,
          },
          { signal: controller.signal },
        )
        [Symbol.asyncIterator]()

      const remainingMs = Math.max(0, turn.expiresAtMs - this.#clock.now())
      const deadline = new Promise<'deadline'>((resolve) => {
        deadlineTimer = setTimeout(() => resolve('deadline'), remainingMs)
      })
      const aborted = new Promise<'aborted'>((resolve) => {
        if (controller.signal.aborted) {
          resolve('aborted')
          return
        }
        controller.signal.addEventListener('abort', () => resolve('aborted'), { once: true })
      })

      while (true) {
        if (controller.signal.aborted) {
          outcome = 'interrupted'
          break
        }
        if (this.#clock.now() >= turn.expiresAtMs) {
          controller.abort()
          outcome = 'timeout'
          break
        }

        const next = await Promise.race([
          iterator.next().then((value) => ({ kind: 'next' as const, value })),
          deadline.then(() => ({ kind: 'deadline' as const })),
          aborted.then(() => ({ kind: 'aborted' as const })),
        ])

        if (next.kind === 'deadline') {
          controller.abort()
          outcome = 'timeout'
          break
        }
        if (next.kind === 'aborted') {
          outcome = 'interrupted'
          break
        }

        if (next.value.done === true) break

        const chunk = next.value.value
        if (controller.signal.aborted) {
          outcome = 'interrupted'
          break
        }
        if (sawDone) {
          outcome = 'provider_failure'
          failureDetail = 'provider yielded a chunk after the final chunk'
          break
        }
        if (typeof chunk.text !== 'string') {
          outcome = 'provider_failure'
          failureDetail = 'provider yielded a non-string chunk'
          break
        }

        if (chunk.text.length > 0) {
          this.#emit('persona.response.chunk', {
            grantId: turn.grantId,
            text: chunk.text,
            sequence,
          })
          text += chunk.text
          sequence += 1
        }
        if (chunk.usage !== undefined) usage = chunk.usage
        if (chunk.done) sawDone = true
      }

      if (outcome === 'committed' && controller.signal.aborted) {
        outcome = 'interrupted'
      } else if (outcome === 'committed' && !sawDone) {
        outcome = 'provider_failure'
        failureDetail = 'stream ended without a final chunk'
      }
    } catch (error) {
      if (controller.signal.aborted) {
        outcome = 'interrupted'
      } else {
        outcome = 'provider_failure'
        failureDetail = describeModelError(error)
      }
    } finally {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
      const closeIterator = iterator
      const close = (async () => {
        try {
          await closeIterator?.return?.()
        } catch {}
      })()
      await settleWithin(close, MAX_ITERATOR_CLOSE_MS)
    }

    if (outcome === 'committed') {
      this.#emit('persona.response.committed', {
        grantId: turn.grantId,
        text,
        ...(usage === undefined ? {} : { usage }),
      })
      this.#appendMessage({ role: 'assistant', content: text })
      if (turn.greeting) {
        this.#greetingCommitted = true
        return
      }
      if (this.#director === undefined) return

      this.#learnerTurns += 1
      if (this.#director.closingTurnDelivered()) {
        this.#completeNaturally()
        return
      }
      this.#director.schedule(this.#messages, this.#learnerTurns)
      return
    }

    if (text.length > 0) this.#appendMessage({ role: 'assistant', content: text })

    const reason =
      outcome === 'timeout'
        ? 'timeout'
        : outcome === 'interrupted'
          ? 'interrupted'
          : 'provider_failure'

    this.#emit('persona.response.cancelled', {
      grantId: turn.grantId,
      reason,
      ...(text.length === 0 ? {} : { partialText: text }),
      ...(failureDetail === undefined ? {} : { detail: failureDetail }),
    })
  }

  #stageMessages(): TextModelMessage[] {
    return this.#director?.stageMessages() ?? []
  }

  #completeNaturally(): void {
    if (this.#closed) return
    this.#closed = true
    this.#director?.stop()
    this.#emit('session.completed', { reason: 'wrap_up' })
    this.#queue.close()
    this.#closing = Promise.resolve()
    this.#resolveCompleted()
  }
}

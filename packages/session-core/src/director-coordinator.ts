import type { Clock } from '@rp/shared'
import type {
  SessionDirectorClosure,
  SessionDirectorContext,
  SessionDirectorCue,
  SessionDirectorDecision,
  SessionDirectorPhase,
  SessionDirectorPort,
  SessionTurnStage,
} from './director-port.js'
import { SessionDriverError } from './errors.js'
import type { EventPayloadFor, SessionEventName } from './events.js'
import type { TextModelMessage } from './model-port.js'

/**
 * Background Fast Director coordinator (V1 D3).
 *
 * Owns the director's mutable phase/cue state and the single in-flight call.
 * The session driver calls it on the hot path only for cheap reads; the actual
 * `decide()` never blocks a reply. Losing a race with a new learner turn is a
 * `stale_dropped` fallback, not a late update.
 */

export type DirectorEmit = <Name extends SessionEventName>(
  type: Name,
  payload: EventPayloadFor<Name>,
) => void

export interface DirectorCoordinatorOptions<DirectorInput> {
  readonly director: SessionDirectorPort<DirectorInput>
  readonly phases: readonly SessionDirectorPhase[]
  readonly buildInput: (context: SessionDirectorContext) => DirectorInput
  readonly renderCue: (stage: SessionTurnStage) => string
  readonly maxTurns: number
  readonly clock: Clock
  readonly emit: DirectorEmit
  readonly onComplete: () => void
  readonly isClosed: () => boolean
}

export class DirectorCoordinator<DirectorInput> {
  readonly #options: DirectorCoordinatorOptions<DirectorInput>
  #phaseIndex = 0
  #cue: SessionDirectorCue = 'neutral'
  #cueNote: string | undefined
  #closure: SessionDirectorClosure = 'none'
  #inFlight: { readonly controller: AbortController; stale: boolean } | undefined

  constructor(options: DirectorCoordinatorOptions<DirectorInput>) {
    if (options.phases.length === 0) {
      throw new SessionDriverError('a director requires at least one scenario phase')
    }
    if (!Number.isInteger(options.maxTurns) || options.maxTurns < 1) {
      throw new SessionDriverError('maxDirectorTurns must be a positive integer')
    }
    this.#options = options
  }

  /** Plain-text stage directive for a post-greeting turn. */
  stageMessages(): TextModelMessage[] {
    const text = this.#options.renderCue({
      phase: this.#options.phases[this.#phaseIndex],
      cue: this.#cue,
      cueNote: this.#cueNote,
      closure: this.#closure,
    })
    return text.trim() === '' ? [] : [{ role: 'system', content: text }]
  }

  /** Abort the previous decision; its settle handler records stale_dropped. */
  dropStale(): void {
    const inFlight = this.#inFlight
    if (inFlight === undefined) return
    inFlight.stale = true
    inFlight.controller.abort()
  }

  /** Stop without emitting; used when the session closes for any reason. */
  stop(): void {
    const inFlight = this.#inFlight
    if (inFlight === undefined) return
    inFlight.stale = true
    inFlight.controller.abort()
    this.#inFlight = undefined
  }

  /** True when the turn that just committed used the closing directive. */
  closingTurnDelivered(): boolean {
    return this.#closure === 'wrap_up_next'
  }

  /** Run one decision in the background. Never returns a promise to the caller. */
  schedule(messages: readonly TextModelMessage[], turnNumber: number): void {
    this.dropStale()
    const controller = new AbortController()
    const record: { readonly controller: AbortController; stale: boolean } = {
      controller,
      stale: false,
    }
    this.#inFlight = record

    const context: SessionDirectorContext = {
      messages: messages.map((message) => ({
        role: message.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: message.content,
      })),
      phase: this.#options.phases[this.#phaseIndex],
      phases: this.#options.phases,
      turnNumber,
      maxTurns: this.#options.maxTurns,
    }
    const input = this.#options.buildInput(context)
    const startedAt = this.#options.clock.now()
    const director = this.#options.director

    void (async () => {
      try {
        const decision = await director.decide(input, { signal: controller.signal })
        if (this.#options.isClosed()) return
        const latencyMs = Math.max(0, this.#options.clock.now() - startedAt)
        if (record.stale) {
          this.#emitFallback('stale_dropped', latencyMs)
          return
        }
        this.#apply(decision, latencyMs)
      } catch (error) {
        if (this.#options.isClosed()) return
        const latencyMs = Math.max(0, this.#options.clock.now() - startedAt)
        if (record.stale) {
          this.#emitFallback('stale_dropped', latencyMs)
          return
        }
        this.#emitFallback(directorFailureReason(error), latencyMs)
      } finally {
        if (this.#inFlight === record) this.#inFlight = undefined
      }
    })()
  }

  #apply(decision: SessionDirectorDecision, latencyMs: number): void {
    let nextPhaseIndex = this.#phaseIndex
    if (decision.nextPhase !== undefined) {
      const index = this.#options.phases.findIndex((phase) => phase.id === decision.nextPhase)
      if (index < this.#phaseIndex || index > this.#phaseIndex + 1) {
        this.#emitFallback('invalid_output', latencyMs)
        return
      }
      nextPhaseIndex = index
    }
    if (
      decision.cueNote !== undefined &&
      (decision.cueNote.length < 1 || decision.cueNote.length > 60)
    ) {
      this.#emitFallback('invalid_output', latencyMs)
      return
    }

    this.#phaseIndex = nextPhaseIndex
    this.#cue = decision.cue
    this.#cueNote = decision.cueNote
    this.#closure = decision.closure

    const phase = this.#options.phases[this.#phaseIndex]!
    this.#options.emit('director.decision', {
      phase: phase.id,
      cue: decision.cue,
      ...(decision.cueNote === undefined ? {} : { cueNote: decision.cueNote }),
      closure: decision.closure,
      latencyMs,
      modelId: this.#options.director.modelId,
    })

    if (decision.closure === 'already_closed') this.#options.onComplete()
  }

  #emitFallback(
    reason: 'timeout' | 'provider_error' | 'invalid_output' | 'stale_dropped',
    latencyMs: number,
  ): void {
    this.#options.emit('director.fallback', {
      reason,
      latencyMs,
      modelId: this.#options.director.modelId,
    })
  }
}

/** Map a Director failure to its content-free transcript reason. */
export function directorFailureReason(
  error: unknown,
): 'timeout' | 'provider_error' | 'invalid_output' {
  if (error instanceof Error && error.name === 'DirectorParseError') return 'invalid_output'
  if (
    typeof error === 'object' &&
    error !== null &&
    'kind' in error &&
    (error as { kind?: unknown }).kind === 'timeout'
  ) {
    return 'timeout'
  }
  return 'provider_error'
}

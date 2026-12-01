import { FakeClock } from '@rp/shared'
import { describe, expect, it, vi } from 'vitest'
import { DirectorCoordinator, directorFailureReason } from './director-coordinator.js'
import type {
  SessionDirectorContext,
  SessionDirectorDecision,
  SessionDirectorPort,
  SessionTurnStage,
} from './director-port.js'
import { SessionDriverError } from './errors.js'

const PHASES = [
  { id: 'opening_pushback', goal: 'g1', resistance: 'r1', exitSignal: 'e1' },
  { id: 'negotiation', goal: 'g2', resistance: 'r2', exitSignal: 'e2' },
  { id: 'wrap_up', goal: 'g3', resistance: 'r3', exitSignal: 'e3' },
] as const

interface PendingCall {
  readonly signal: AbortSignal
  readonly resolve: (decision: SessionDirectorDecision) => void
  readonly reject: (error: unknown) => void
}

function makeHarness(
  options: {
    clockMs?: number
    closed?: boolean
    maxTurns?: number
    cueText?: string
  } = {},
) {
  let clockMs = options.clockMs ?? 1_000
  let closed = options.closed ?? false
  let cueText = options.cueText ?? 'STAGE'
  const pending: PendingCall[] = []
  const contexts: SessionDirectorContext[] = []
  const emitted: { type: string; payload: unknown }[] = []
  const stages: SessionTurnStage[] = []
  const onComplete = vi.fn()

  const director: SessionDirectorPort<SessionDirectorContext> = {
    modelId: 'test/coordinator-director',
    decide(input, { signal }) {
      contexts.push(input)
      return new Promise<SessionDirectorDecision>((resolve, reject) => {
        pending.push({ signal, resolve, reject })
      })
    },
  }

  const coordinator = new DirectorCoordinator<SessionDirectorContext>({
    director,
    phases: PHASES,
    buildInput: (context) => context,
    renderCue: (stage) => {
      stages.push(stage)
      return cueText
    },
    maxTurns: options.maxTurns ?? 6,
    clock: {
      now: () => clockMs,
      sleep: async () => undefined,
      advance: async (ms: number) => {
        clockMs += ms
      },
    },
    emit: (type, payload) => emitted.push({ type, payload }),
    onComplete,
    isClosed: () => closed,
  })

  return {
    director,
    coordinator,
    pending,
    contexts,
    emitted,
    stages,
    onComplete,
    setClock(ms: number) {
      clockMs = ms
    },
    setClosed(value: boolean) {
      closed = value
    },
    setCueText(value: string) {
      cueText = value
    },
  }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('DirectorCoordinator', () => {
  it('validates phases and maxTurns at construction', () => {
    const { director } = makeHarness()
    const base = {
      director,
      phases: PHASES,
      buildInput: (ctx: SessionDirectorContext) => ctx,
      renderCue: () => 'cue',
      clock: new FakeClock(0),
      emit: () => undefined,
      onComplete: () => undefined,
      isClosed: () => false,
    }

    expect(() => new DirectorCoordinator({ ...base, phases: [], maxTurns: 1 })).toThrow(
      new SessionDriverError('a director requires at least one scenario phase'),
    )
    expect(() => new DirectorCoordinator({ ...base, maxTurns: 0 })).toThrow(
      new SessionDriverError('maxDirectorTurns must be a positive integer'),
    )
    expect(() => new DirectorCoordinator({ ...base, maxTurns: 1.5 })).toThrow(
      new SessionDriverError('maxDirectorTurns must be a positive integer'),
    )
    expect(() => new DirectorCoordinator({ ...base, maxTurns: 1 })).not.toThrow()
  })

  it('renders stageMessages only when non-empty and exposes initial state', () => {
    const h = makeHarness({ cueText: 'TURN STAGE' })
    expect(h.coordinator.stageMessages()).toEqual([{ role: 'system', content: 'TURN STAGE' }])
    expect(h.stages.at(-1)).toEqual({
      phase: PHASES[0],
      cue: 'neutral',
      cueNote: undefined,
      closure: 'none',
    })
    expect(h.coordinator.closingTurnDelivered()).toBe(false)

    h.setCueText('   ')
    expect(h.coordinator.stageMessages()).toEqual([])
  })

  it('forwards bounded context, computes non-negative latencyMs, and updates state cleanly', async () => {
    const h = makeHarness({ clockMs: 1_000, maxTurns: 6 })
    h.coordinator.schedule(
      [
        { role: 'assistant', content: 'How is the report?' },
        { role: 'user', content: 'Almost done.' },
      ],
      1,
    )

    expect(h.contexts[0]).toEqual({
      messages: [
        { role: 'assistant', content: 'How is the report?' },
        { role: 'user', content: 'Almost done.' },
      ],
      phase: PHASES[0],
      phases: PHASES,
      turnNumber: 1,
      maxTurns: 6,
    })

    h.setClock(1_250)
    h.pending[0]!.resolve({
      speaker: 'manager',
      nextPhase: 'opening_pushback',
      cue: 'probe',
      cueNote: 'a',
      closure: 'wrap_up_next',
    })
    await flush()

    expect(h.emitted).toEqual([
      {
        type: 'director.decision',
        payload: {
          phase: 'opening_pushback',
          cue: 'probe',
          cueNote: 'a',
          closure: 'wrap_up_next',
          latencyMs: 250,
          modelId: 'test/coordinator-director',
        },
      },
    ])
    expect(h.coordinator.closingTurnDelivered()).toBe(true)
    expect(h.onComplete).not.toHaveBeenCalled()

    h.coordinator.stageMessages()
    expect(h.stages.at(-1)).toEqual({
      phase: PHASES[0],
      cue: 'probe',
      cueNote: 'a',
      closure: 'wrap_up_next',
    })
  })

  it('clamps negative clock skew to zero on both success and failure', async () => {
    const h = makeHarness({ clockMs: 500 })
    h.coordinator.schedule([{ role: 'user', content: 'hi' }], 1)
    h.setClock(100)
    h.pending[0]!.resolve({ speaker: 'manager', cue: 'neutral', closure: 'none' })
    await flush()
    expect(h.emitted[0]).toStrictEqual({
      type: 'director.decision',
      payload: {
        phase: 'opening_pushback',
        cue: 'neutral',
        closure: 'none',
        latencyMs: 0,
        modelId: 'test/coordinator-director',
      },
    })
    expect('cueNote' in (h.emitted[0]!.payload as Record<string, unknown>)).toBe(false)

    h.setClock(500)
    h.coordinator.schedule([{ role: 'user', content: 'again' }], 2)
    h.setClock(100)
    h.pending[1]!.reject(new Error('boom'))
    await flush()
    expect(h.emitted[1]).toEqual({
      type: 'director.fallback',
      payload: {
        reason: 'provider_error',
        latencyMs: 0,
        modelId: 'test/coordinator-director',
      },
    })
  })

  it('rejects undeclared or backwards phases and out-of-range cueNotes as invalid_output without mutating state', async () => {
    const h = makeHarness({ clockMs: 10 })
    const badDecisions: SessionDirectorDecision[] = [
      { speaker: 'manager', nextPhase: 'unknown_phase', cue: 'concede', closure: 'already_closed' },
      { speaker: 'manager', cue: 'push_back', cueNote: '', closure: 'already_closed' },
      {
        speaker: 'manager',
        cue: 'push_back',
        cueNote: 'x'.repeat(61),
        closure: 'already_closed',
      },
    ]

    for (const [index, bad] of badDecisions.entries()) {
      h.coordinator.schedule([{ role: 'user', content: `turn ${index}` }], index + 1)
      h.pending[index]!.resolve(bad)
      await flush()
    }

    expect(h.emitted).toHaveLength(badDecisions.length)
    for (const event of h.emitted) {
      expect(event).toEqual({
        type: 'director.fallback',
        payload: {
          reason: 'invalid_output',
          latencyMs: 0,
          modelId: 'test/coordinator-director',
        },
      })
    }
    expect(h.onComplete).not.toHaveBeenCalled()
    h.coordinator.stageMessages()
    expect(h.stages.at(-1)).toEqual({
      phase: PHASES[0],
      cue: 'neutral',
      cueNote: undefined,
      closure: 'none',
    })

    // Valid step to phase[1] with 60-char cueNote succeeds; backwards step then fails.
    const validNote = 'x'.repeat(60)
    h.coordinator.schedule([{ role: 'user', content: 'advance' }], 5)
    h.pending.at(-1)!.resolve({
      speaker: 'manager',
      nextPhase: 'negotiation',
      cue: 'push_back',
      cueNote: validNote,
      closure: 'none',
    })
    await flush()
    expect(h.emitted.at(-1)).toEqual({
      type: 'director.decision',
      payload: {
        phase: 'negotiation',
        cue: 'push_back',
        cueNote: validNote,
        closure: 'none',
        latencyMs: 0,
        modelId: 'test/coordinator-director',
      },
    })

    h.coordinator.schedule([{ role: 'user', content: 'backwards' }], 6)
    h.pending.at(-1)!.resolve({
      speaker: 'manager',
      nextPhase: 'opening_pushback',
      cue: 'neutral',
      closure: 'none',
    })
    await flush()
    expect(h.emitted.at(-1)?.type).toBe('director.fallback')
    h.coordinator.stageMessages()
    expect(h.stages.at(-1)?.phase?.id).toBe('negotiation')
  })

  it('allows a forward phase jump straight to wrap_up with closure', async () => {
    const h = makeHarness({ clockMs: 25 })
    h.coordinator.schedule([{ role: 'user', content: 'agreed and goodbye' }], 2)
    h.pending[0]!.resolve({
      speaker: 'manager',
      nextPhase: 'wrap_up',
      cue: 'wrap_up',
      closure: 'already_closed',
    })
    await flush()

    expect(h.emitted).toEqual([
      {
        type: 'director.decision',
        payload: {
          phase: 'wrap_up',
          cue: 'wrap_up',
          closure: 'already_closed',
          latencyMs: 0,
          modelId: 'test/coordinator-director',
        },
      },
    ])
    h.coordinator.stageMessages()
    expect(h.stages.at(-1)).toEqual({
      phase: PHASES[2],
      cue: 'wrap_up',
      cueNote: undefined,
      closure: 'already_closed',
    })
    expect(h.onComplete).toHaveBeenCalledTimes(1)
  })

  it('drops stale resolutions and keeps newer in-flight calls tracked until settled or stopped', async () => {
    const h = makeHarness({ clockMs: 100 })

    // Superseding schedule() aborts the first call and records stale_dropped when it resolves late.
    h.coordinator.schedule([{ role: 'user', content: 'first' }], 1)
    const first = h.pending[0]!
    h.setClock(150)
    h.coordinator.schedule([{ role: 'user', content: 'second' }], 2)
    const second = h.pending[1]!

    expect(first.signal.aborted).toBe(true)
    expect(second.signal.aborted).toBe(false)

    // First call ignores abort and resolves late: must emit stale_dropped and NOT clear second's inFlight.
    h.setClock(200)
    first.resolve({ speaker: 'manager', nextPhase: 'negotiation', cue: 'concede', closure: 'none' })
    await flush()

    expect(h.emitted).toEqual([
      {
        type: 'director.fallback',
        payload: {
          reason: 'stale_dropped',
          latencyMs: 100,
          modelId: 'test/coordinator-director',
        },
      },
    ])
    h.coordinator.stageMessages()
    expect(h.stages.at(-1)?.phase?.id).toBe('opening_pushback')

    // Second call must STILL be tracked and abortable by stop().
    h.coordinator.stop()
    expect(second.signal.aborted).toBe(true)
    second.resolve({ speaker: 'manager', cue: 'probe', closure: 'none' })
    await flush()
    expect(h.emitted).toHaveLength(2)
    expect(h.emitted[1]).toEqual({
      type: 'director.fallback',
      payload: {
        reason: 'stale_dropped',
        latencyMs: 50,
        modelId: 'test/coordinator-director',
      },
    })
    h.coordinator.stageMessages()
    expect(h.stages.at(-1)?.cue).toBe('neutral')

    // Calling stop() when idle is a safe no-op.
    h.coordinator.stop()
  })

  it('suppresses emission on resolve and reject when isClosed becomes true', async () => {
    const h = makeHarness({ clockMs: 100 })
    h.coordinator.schedule([{ role: 'user', content: 'one' }], 1)
    h.setClosed(true)
    h.pending[0]!.resolve({ speaker: 'manager', cue: 'neutral', closure: 'none' })
    await flush()

    h.coordinator.schedule([{ role: 'user', content: 'two' }], 2)
    h.pending[1]!.reject(new Error('late error'))
    await flush()

    expect(h.emitted).toEqual([])
  })

  it('calls onComplete on already_closed', async () => {
    const h = makeHarness()
    h.coordinator.schedule([{ role: 'user', content: 'bye' }], 1)
    h.pending[0]!.resolve({ speaker: 'manager', cue: 'wrap_up', closure: 'already_closed' })
    await flush()

    expect(h.onComplete).toHaveBeenCalledTimes(1)
  })
})

describe('directorFailureReason', () => {
  it('maps parse errors, timeouts and provider errors accurately', () => {
    const parseErr = Object.assign(new Error('bad'), { name: 'DirectorParseError' })
    expect(directorFailureReason(parseErr)).toBe('invalid_output')
    expect(directorFailureReason({ kind: 'timeout' })).toBe('timeout')
    expect(directorFailureReason({ kind: 'provider_error' })).toBe('provider_error')
    expect(directorFailureReason(null)).toBe('provider_error')
    expect(directorFailureReason('timeout')).toBe('provider_error')
    expect(directorFailureReason({})).toBe('provider_error')
    expect(directorFailureReason(new Error('network'))).toBe('provider_error')
  })
})

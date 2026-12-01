import { FakeClock } from '@rp/shared'
import { describe, expect, it } from 'vitest'
import {
  SessionClosedError,
  createTextSessionDriver,
  type SessionDirectorDecision,
  type SessionDirectorPort,
  type SessionEvent,
  type TextModelPort,
  type TextModelRequest,
} from './index.js'

/**
 * Async Director integration (V1 D3).
 *
 * A controlled Director and a scripted model make the background timing
 * deterministic: `send()` must finish before any decision resolves.
 */

const PHASES = [
  { id: 'opening_pushback', goal: 'g', resistance: 'r', exitSignal: 'e' },
  { id: 'negotiation', goal: 'g2', resistance: 'r2', exitSignal: 'e2' },
  { id: 'wrap_up', goal: 'g3', resistance: 'r3', exitSignal: 'e3' },
] as const

interface Pending {
  readonly resolve: (decision: SessionDirectorDecision) => void
  readonly reject: (error: unknown) => void
}

function controlledDirector() {
  const pending: Pending[] = []
  const inputs: { turn: number }[] = []
  const director: SessionDirectorPort<{ turn: number }> = {
    modelId: 'test/director',
    decide(input, { signal }) {
      inputs.push(input)
      return new Promise<SessionDirectorDecision>((resolve, reject) => {
        pending.push({ resolve, reject })
        signal.addEventListener(
          'abort',
          () => reject(Object.assign(new Error('aborted'), { kind: 'aborted' })),
          { once: true },
        )
      })
    },
  }
  return {
    director,
    inputs,
    pending,
    resolveNext(decision: SessionDirectorDecision) {
      pending.shift()?.resolve(decision)
    },
    rejectNext(error: unknown) {
      pending.shift()?.reject(error)
    },
  }
}

function streamingModel(): TextModelPort & { requests: TextModelRequest[] } {
  const requests: TextModelRequest[] = []
  return {
    kind: 'canned',
    label: 'test',
    requests,
    async *complete(request) {
      requests.push(request)
      yield { text: 'Reply.', done: true }
    },
  }
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function buildDriver(controlled = controlledDirector()) {
  const model = streamingModel()
  const stages: string[] = []
  const driver = createTextSessionDriver<unknown, unknown, { turn: number }>({
    sessionId: 'session-1',
    lang: 'en',
    clock: new FakeClock(0),
    model,
    personaId: 'manager',
    director: controlled.director,
    directorPhases: PHASES,
    buildDirectorInput: (context) => ({ turn: context.turnNumber }),
    renderTurnCue: (stage) => {
      const text = `TURN STAGE\nPhase: ${stage.phase?.id ?? 'none'}\nCue: ${stage.cue}\nClosure: ${stage.closure}`
      stages.push(text)
      return text
    },
  })
  const events: SessionEvent[] = []
  const consumer = (async () => {
    for await (const event of driver.events) events.push(event)
  })()
  return { driver, model, controlled, stages, events, consumer }
}

describe('async Director in the single-persona driver', () => {
  it('never blocks the reply on a slow Director (0 ms hot path)', async () => {
    const { driver, controlled, events, consumer } = buildDriver()

    await driver.start()
    await driver.send('hello')

    expect(events.some((event) => event.type === 'persona.response.committed')).toBe(true)
    expect(controlled.pending).toHaveLength(1)
    expect(controlled.inputs[0]).toEqual({ turn: 1 })

    await driver.close()
    await consumer
  })

  it('skips the Director after the opening greeting and keeps Bucket A isolated', async () => {
    const { driver, model, controlled, consumer } = buildDriver()
    await driver.start()
    await flush()
    expect(controlled.inputs).toHaveLength(0)
    expect(model.requests[0]!.messages.some((m) => m.content.includes('TURN STAGE'))).toBe(false)
    await driver.close()
    await consumer
  })

  it('delivers stage directives to the model and increments learner turnNumber accurately', async () => {
    const { driver, model, controlled, events, stages, consumer } = buildDriver()

    await driver.start()
    expect(model.requests).toHaveLength(1)
    expect(model.requests[0]!.messages.some((m) => m.content.includes('TURN STAGE'))).toBe(false)

    await driver.send('I need more time.')
    expect(controlled.inputs[0]).toEqual({ turn: 1 })
    expect(model.requests[1]!.messages[0]).toEqual({
      role: 'system',
      content: 'TURN STAGE\nPhase: opening_pushback\nCue: neutral\nClosure: none',
    })

    controlled.resolveNext({
      speaker: 'manager',
      nextPhase: 'negotiation',
      cue: 'push_back',
      closure: 'none',
      cueNote: 'That date is still vague.',
    })
    await flush()

    const decision = events.find((event) => event.type === 'director.decision')
    expect(decision?.payload).toMatchObject({
      phase: 'negotiation',
      cue: 'push_back',
      cueNote: 'That date is still vague.',
      closure: 'none',
      modelId: 'test/director',
    })

    await driver.send('Maybe Monday?')
    expect(controlled.inputs[1]).toEqual({ turn: 2 })
    expect(stages.at(-1)).toContain('Phase: negotiation')
    expect(stages.at(-1)).toContain('Cue: push_back')
    expect(model.requests[2]!.messages).toContainEqual({
      role: 'system',
      content: 'TURN STAGE\nPhase: negotiation\nCue: push_back\nClosure: none',
    })

    controlled.resolveNext({ speaker: 'manager', cue: 'neutral', closure: 'none' })
    await flush()
    await driver.close()
    await consumer
  })

  it('drops a stale decision when a new turn starts first', async () => {
    const { driver, controlled, events, consumer } = buildDriver()

    await driver.start()
    await driver.send('First.')
    expect(controlled.pending).toHaveLength(1)

    await driver.send('Second.')
    await flush()

    expect(
      events.some(
        (event) => event.type === 'director.fallback' && event.payload.reason === 'stale_dropped',
      ),
    ).toBe(true)
    expect(events.some((event) => event.type === 'director.decision')).toBe(false)

    await driver.close()
    await consumer
  })

  it.each([
    ['timeout', Object.assign(new Error('slow'), { kind: 'timeout' })],
    ['provider_error', new Error('provider down')],
    ['invalid_output', Object.assign(new Error('bad json'), { name: 'DirectorParseError' })],
  ] as const)('records a %s fallback and keeps the session alive', async (reason, error) => {
    const { driver, controlled, events, consumer } = buildDriver()

    await driver.start()
    await driver.send('hello')
    controlled.rejectNext(error)
    await flush()

    const fallback = events.find((event) => event.type === 'director.fallback')
    expect(fallback?.payload).toMatchObject({ reason, modelId: 'test/director' })

    await driver.send('still here?')
    expect(events.filter((event) => event.type === 'persona.response.committed')).toHaveLength(3)

    await driver.close()
    await consumer
  })

  it('closes once after a wrap_up_next closing turn', async () => {
    const { driver, controlled, events, stages, consumer } = buildDriver()

    await driver.start()
    await driver.send('We agree.')
    controlled.resolveNext({ speaker: 'manager', cue: 'wrap_up', closure: 'wrap_up_next' })
    await flush()

    await driver.send('Thanks.')
    await flush()
    expect(stages.at(-1)).toContain('Closure: wrap_up_next')
    const completed = events.find((event) => event.type === 'session.completed')
    expect(completed?.payload).toEqual({ reason: 'wrap_up' })
    expect(events.filter((event) => event.type === 'session.completed')).toHaveLength(1)

    await driver.close()
    await consumer
    expect(events.filter((event) => event.type === 'session.completed')).toHaveLength(1)
    await expect(driver.completed).resolves.toBeUndefined()
  })

  it('closes immediately on already_closed without a second turn', async () => {
    const { driver, controlled, events, consumer } = buildDriver()

    await driver.start()
    await driver.send('Goodbye.')
    controlled.resolveNext({ speaker: 'manager', cue: 'wrap_up', closure: 'already_closed' })
    await flush()

    expect(events.filter((event) => event.type === 'session.completed')).toHaveLength(1)
    expect(events.filter((event) => event.type === 'persona.response.committed')).toHaveLength(2)
    await expect(driver.send('one more')).rejects.toBeInstanceOf(SessionClosedError)

    await driver.close()
    await consumer
  })

  it('requires phases, an input builder and a cue renderer', () => {
    const { director } = controlledDirector()
    const model = streamingModel()
    expect(() =>
      createTextSessionDriver({
        sessionId: 's',
        lang: 'en',
        clock: new FakeClock(0),
        model,
        director,
      }),
    ).toThrow(/at least one scenario phase/u)
    expect(() =>
      createTextSessionDriver({
        sessionId: 's',
        lang: 'en',
        clock: new FakeClock(0),
        model,
        director,
        directorPhases: PHASES,
      }),
    ).toThrow(/buildDirectorInput and renderTurnCue/u)
  })

  it('requires each Director wiring function independently', () => {
    const { director } = controlledDirector()
    const model = streamingModel()
    expect(() =>
      createTextSessionDriver({
        sessionId: 's',
        lang: 'en',
        clock: new FakeClock(0),
        model,
        director,
        directorPhases: PHASES,
        renderTurnCue: () => 'cue',
      }),
    ).toThrow(/buildDirectorInput/u)
    expect(() =>
      createTextSessionDriver({
        sessionId: 's',
        lang: 'en',
        clock: new FakeClock(0),
        model,
        director,
        directorPhases: PHASES,
        buildDirectorInput: () => ({ turn: 0 }),
      }),
    ).toThrow(/renderTurnCue/u)
  })

  it('does not advance learner turnNumber when a turn is cancelled by provider failure', async () => {
    const controlled = controlledDirector()
    let fail = true
    const model: TextModelPort = {
      kind: 'canned',
      label: 'flaky',
      async *complete() {
        if (fail) {
          throw new Error('model glitch')
        }
        yield { text: 'Recovered.', done: true }
      },
    }
    const driver = createTextSessionDriver<unknown, unknown, { turn: number }>({
      sessionId: 'session-flaky',
      lang: 'en',
      clock: new FakeClock(0),
      model,
      personaId: 'manager',
      director: controlled.director,
      directorPhases: PHASES,
      buildDirectorInput: (context) => ({ turn: context.turnNumber }),
      renderTurnCue: () => 'cue',
    })
    const events: SessionEvent[] = []
    const consumer = (async () => {
      for await (const event of driver.events) events.push(event)
    })()

    fail = false
    await driver.start()
    fail = true
    await driver.send('Attempt one')
    await flush()
    expect(controlled.inputs).toHaveLength(0)

    fail = false
    await driver.send('Attempt two')
    expect(controlled.inputs).toEqual([{ turn: 1 }])

    await driver.close()
    await consumer
  })
})

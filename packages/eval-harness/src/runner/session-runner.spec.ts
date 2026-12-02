import { FakeClock, hashValue } from '@rp/shared'
import {
  TRANSCRIPT_SCHEMA_VERSION,
  expectedContentClass,
  normalizedTranscriptJsonl,
  type SessionDirectorPort,
  type SessionEventName,
} from '@rp/session-core'
import { describe, expect, it, vi } from 'vitest'
import type { CompletionProvider } from './canned-provider.js'
import { ProviderUnavailableError, createCannedProvider } from './canned-provider.js'
import {
  PlainTextPolicyError,
  buildSessionCannedEntries,
  runSessionTask,
  type SessionDirectorWiring,
} from './session-runner.js'
import { resolveSessionPrompt } from './session-prompt.js'
import {
  DATE,
  multiPersonaTask,
  run,
  sessionTask,
  shadowJudge,
  textProvider,
} from './session.fixtures.js'

describe('session runner', () => {
  it('greets first, then sends every scripted learner turn', async () => {
    const requests: string[][] = []
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'capture',
      async *complete(request) {
        requests.push(request.messages.map((message) => `${message.role}:${message.content}`))
        yield { text: 'Okay.', done: false }
        yield { text: '', done: true }
      },
    }

    const result = await run(sessionTask(), provider)

    expect(requests).toHaveLength(3)
    expect(requests[0]?.[0]).toContain('## Opening')
    expect(requests[0]?.[0]).not.toContain('## Goals')
    expect(requests[1]?.[0]).toContain('## Goals')
    expect(requests[1]?.[1]).toBe('assistant:Okay.')
    expect(requests[1]?.[2]).toBe('user:I need two more days.')

    const committed = result.records
      .filter((record) => record.kind === 'persona.response.committed')
      .map((record) => (record.payload as { text: string }).text)
    expect(committed).toEqual(['Okay.', 'Okay.', 'Okay.'])
    expect(result.records.at(-1)?.kind).toBe('session.completed')
    expect(result.promptHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('cleans Markdown and emoji before the transcript sees them', async () => {
    const result = await run(sessionTask(), textProvider('**Hello** there 😀. Next.'))
    const committed = result.records
      .filter((record) => record.kind === 'persona.response.committed')
      .map((record) => (record.payload as { text: string }).text)

    expect(committed).toEqual(['Hello there. Next.', 'Hello there. Next.', 'Hello there. Next.'])
  })

  it('rejects an empty reply after filtering', async () => {
    await expect(run(sessionTask(), textProvider('😀🎉'))).rejects.toBeInstanceOf(
      PlainTextPolicyError,
    )
  })

  it('turns a provider failure into an infrastructure error, not a pass', async () => {
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'failing',
      complete() {
        throw new Error('provider down')
      },
    }
    await expect(run(sessionTask(), provider)).rejects.toMatchObject({
      name: 'ProviderUnavailableError',
    })
  })

  it('replays a canned session by the full request hash', async () => {
    const task = sessionTask()
    const entries = buildSessionCannedEntries(task, DATE)
    const provider = createCannedProvider(entries, 'canned-session')
    const result = await run(task, provider)

    const committed = result.records
      .filter((record) => record.kind === 'persona.response.committed')
      .map((record) => (record.payload as { text: string }).text)
    expect(committed).toEqual(task.session?.recordedPersonaTurns)
  })

  it('replays a canned generic session by the full request hash', async () => {
    const task = sessionTask()
    const entries = buildSessionCannedEntries(task, DATE, 'harmony', 'generic')
    const provider = createCannedProvider(entries, 'canned-session')
    const result = await run(task, provider, 'generic')

    const committed = result.records
      .filter((record) => record.kind === 'persona.response.committed')
      .map((record) => (record.payload as { text: string }).text)
    expect(committed).toEqual(task.session?.recordedPersonaTurns)
  })

  it('rejects a persona recording when the run asks for generic', async () => {
    const task = sessionTask()
    const entries = buildSessionCannedEntries(task, DATE)
    const provider = createCannedProvider(entries, 'canned-session')

    await expect(run(task, provider, 'generic')).rejects.toBeInstanceOf(Error)
  })

  it('invalidates a canned recording when the locale changes', async () => {
    const entries = buildSessionCannedEntries(sessionTask(), DATE)
    const localised = sessionTask({ locale: 'en-GB', id: 'en-gb-session-deadline-001' })
    const provider = createCannedProvider(entries, 'canned-session')

    await expect(run(localised, provider)).rejects.toBeInstanceOf(Error)
  })

  it('builds the Gemma pack when the run asks for it', async () => {
    const requests: string[] = []
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'capture',
      async *complete(request) {
        requests.push(request.messages[0]?.content ?? '')
        yield { text: 'Okay.', done: false }
        yield { text: '', done: true }
      },
    }

    const result = await runSessionTask({
      runId: 'm2-session',
      executionId: 'exec-1',
      task: sessionTask(),
      clock: new FakeClock(0),
      provider,
      wallNow: () => 0,
      currentDate: DATE,
      promptStyle: 'gemma',
    })

    expect(requests[0]).toContain('HOW TO REPLY')
    expect(requests[0]).not.toContain('You are ChatGPT')
    expect(result.promptVersion).toBe('m2-prompt-gemma-v3')
  })
})

describe('session runner transcript envelope', () => {
  it('writes exact records with one seq per event and the injected clock', async () => {
    const task = sessionTask()
    let wall = 0
    const result = await runSessionTask({
      runId: 'run-exact',
      executionId: 'exec-exact',
      task,
      clock: new FakeClock(5),
      provider: textProvider('Okay.'),
      wallNow: () => (wall += 1),
      currentDate: DATE,
    })

    expect(result.records[0]).toStrictEqual({
      schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
      runId: 'run-exact',
      executionId: 'exec-exact',
      seq: 0,
      tSim: 5,
      tWall: 1,
      kind: 'session.started',
      payload: { sessionId: task.id, clockMode: 'simulated', lang: 'en' },
      contentClass: 'contentFree',
    })
    expect(result.records.map((record) => record.seq)).toStrictEqual(
      result.records.map((_record, index) => index),
    )
    expect(result.records.every((record) => record.tSim === 5)).toBe(true)
    expect(result.records.every((record) => record.tWall > 0)).toBe(true)
    result.records.forEach((record, index) => {
      expect(record.tWall).toBe(index + 1)
      expect(record.contentClass).toBe(expectedContentClass(record.kind as SessionEventName))
    })
    expect(result.records.at(-1)?.kind).toBe('session.completed')
  })

  it('serializes exactly the records it returns as normalized JSONL', async () => {
    const result = await run(sessionTask(), textProvider('Okay.'))

    expect(result.jsonl).toBe(normalizedTranscriptJsonl(result.records))
    const lines = result.jsonl.trimEnd().split('\n')
    expect(lines).toHaveLength(result.records.length)
    expect(lines.map((line) => JSON.parse(line).seq)).toStrictEqual(
      result.records.map((record) => record.seq),
    )
  })

  it('uses the fixed transcript schema version for every record', async () => {
    const result = await run(sessionTask(), textProvider('Okay.'))

    expect(
      result.records.every((record) => record.schemaVersion === TRANSCRIPT_SCHEMA_VERSION),
    ).toBe(true)
  })
})

describe('session runner prompt identity', () => {
  it('returns the single prompt hash unchanged for a one-persona task', async () => {
    const result = await run(sessionTask(), textProvider('Okay.'))

    expect(result.personaPrompts).toHaveLength(1)
    expect(result.promptHash).toBe(result.personaPrompts[0]?.promptHash)
    expect(result.promptVersion).toBe('m2-prompt-v3')
  })

  it('combines both persona hashes for a multi-persona task', async () => {
    const result = await run(multiPersonaTask(), textProvider('Okay.'))

    const hashes = result.personaPrompts.map((entry) => entry.promptHash)
    expect(new Set(hashes).size).toBe(2)
    expect(result.promptHash).toBe(hashValue(hashes))
    expect(result.promptHash).not.toBe(hashes[0])
  })

  it('labels every provider request with the task and, for two personas, the persona', async () => {
    const requests: Array<Readonly<Record<string, string>> | undefined> = []
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'capture',
      async *complete(request) {
        requests.push(request.metadata)
        yield { text: 'Okay. ', done: false }
        yield { text: '', done: true }
      },
    }

    await run(multiPersonaTask(), provider)

    expect(requests.length).toBeGreaterThanOrEqual(2)
    expect(requests.filter((metadata) => metadata?.personaId === 'peer').length).toBeGreaterThan(0)
    expect(requests.map((metadata) => metadata?.taskId)).toSatisfy((ids: string[]) =>
      ids.every((id) => id === 'en-multi-scope-001'),
    )
    const personaIds = requests.map((metadata) => metadata?.personaId)
    expect(personaIds).toContain('manager')
    expect(personaIds).toContain('peer')
    expect(requests.every((metadata) => metadata?.lang === 'en')).toBe(true)
    expect(requests.every((metadata) => metadata?.locale === 'en')).toBe(true)
  })

  it('does not label a single-persona request with a persona id', async () => {
    const requests: Array<Readonly<Record<string, string>> | undefined> = []
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'capture',
      async *complete(request) {
        requests.push(request.metadata)
        yield { text: 'Okay. ', done: false }
        yield { text: '', done: true }
      },
    }

    await run(sessionTask(), provider)

    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((metadata) => metadata?.taskId === 'en-session-deadline-001')).toBe(true)
    expect(requests.every((metadata) => metadata?.personaId === undefined)).toBe(true)
  })

  it('names the task persona on a single-persona grant', async () => {
    const result = await run(sessionTask(), textProvider('Okay.'))

    const personaIds = result.records
      .filter((record) => record.kind === 'turn.granted')
      .map((record) => (record.payload as { grant: { personaId: string } }).grant.personaId)
    expect(new Set(personaIds)).toStrictEqual(new Set(['manager']))
  })
})

describe('session runner failure policy', () => {
  it('reports a provider failure with its label, reason and sanitized detail', async () => {
    const task = sessionTask()
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'failing',
      complete() {
        throw new Error('provider down')
      },
    }

    await expect(run(task, provider)).rejects.toMatchObject({
      name: 'ProviderUnavailableError',
      providerLabel: 'failing',
      message: `session ${task.id} ended a turn with "provider_failure": Error: provider down; a failed model call is never a pass`,
    })
  })

  it('fails an empty plain-text reply with the policy error name and message', async () => {
    const task = sessionTask()

    await expect(run(task, textProvider('😀🎉'))).rejects.toMatchObject({
      name: 'PlainTextPolicyError',
      message: `session ${task.id} produced an empty reply after plain-text filtering`,
    })
  })

  it('refuses the fixed-rotation baseline for a single-persona task', async () => {
    const task = sessionTask()

    await expect(
      runSessionTask({
        runId: 'm3b-baseline',
        executionId: 'exec-baseline',
        task,
        clock: new FakeClock(0),
        provider: textProvider('Okay.'),
        wallNow: () => 0,
        currentDate: DATE,
        policy: 'fixed-rotation',
      }),
    ).rejects.toThrow(
      `task ${task.id} has one persona; a multi-persona policy or shadow requires two`,
    )
  })

  it('aborts before greeting when the signal is already aborted', async () => {
    let calls = 0
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'capture',
      async *complete() {
        calls += 1
        yield { text: 'Okay.', done: false }
        yield { text: '', done: true }
      },
    }
    const controller = new AbortController()
    controller.abort()

    await expect(
      runSessionTask({
        runId: 'run-abort',
        executionId: 'exec-abort',
        task: sessionTask(),
        clock: new FakeClock(0),
        provider,
        wallNow: () => 0,
        currentDate: DATE,
        signal: controller.signal,
      }),
    ).rejects.toThrow('session run was aborted')
    expect(calls).toBe(0)
  })

  it('aborts between scripted turns without sending the next utterance', async () => {
    let calls = 0
    const controller = new AbortController()
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'capture',
      async *complete() {
        calls += 1
        if (calls === 2) controller.abort()
        yield { text: 'Okay.', done: false }
        yield { text: '', done: true }
      },
    }

    await expect(
      runSessionTask({
        runId: 'run-abort',
        executionId: 'exec-abort',
        task: sessionTask(),
        clock: new FakeClock(0),
        provider,
        wallNow: () => 0,
        currentDate: DATE,
        signal: controller.signal,
      }),
    ).rejects.toThrow('session run was aborted')
    expect(calls).toBe(2)
  })
})

describe('session shadow wiring', () => {
  function slowJudge(ms: number) {
    const base = shadowJudge()
    return {
      async judgeCentral(context: Parameters<typeof base.judgeCentral>[0]) {
        await new Promise((resolve) => setTimeout(resolve, ms))
        return base.judgeCentral(context)
      },
      async judgePersona(
        context: Parameters<typeof base.judgePersona>[0],
        persona: Parameters<typeof base.judgePersona>[1],
      ) {
        await new Promise((resolve) => setTimeout(resolve, ms))
        return base.judgePersona(context, persona)
      },
    }
  }

  it('records shadow arms without a deadline using the documented default', async () => {
    const result = await runSessionTask({
      runId: 'm3b-shadow',
      executionId: 'exec-shadow',
      task: multiPersonaTask(),
      clock: new FakeClock(0),
      provider: textProvider('Okay.'),
      wallNow: () => 0,
      currentDate: DATE,
      shadow: { judge: shadowJudge(), seed: 7 },
    })

    expect(result.shadow?.records).toHaveLength(6)
    expect(result.shadow?.records.every((record) => record.error === undefined)).toBe(true)
  })

  it('applies the requested deadline and records a timeout instead of a decision', async () => {
    const result = await runSessionTask({
      runId: 'm3b-shadow',
      executionId: 'exec-shadow',
      task: multiPersonaTask(),
      clock: new FakeClock(0),
      provider: textProvider('Okay.'),
      wallNow: () => 0,
      currentDate: DATE,
      shadow: { judge: slowJudge(40), seed: 7, deadlineMs: 1 },
    })

    const jevRecords = result.shadow?.records.filter((record) => record.arm !== 'det-central') ?? []
    expect(jevRecords.length).toBeGreaterThan(0)
    expect(
      jevRecords.every(
        (record) => (record.observation as { readonly kind?: unknown }).kind === 'timeout',
      ),
    ).toBe(true)
    expect(jevRecords.every((record) => record.decision === null)).toBe(true)
    expect(jevRecords.every((record) => record.outcome.kind === 'infrastructure_incomplete')).toBe(
      true,
    )
    expect(jevRecords.every((record) => record.agreement === null)).toBe(true)
    expect(jevRecords.every((record) => record.error?.includes('timed out') === true)).toBe(true)
  })
})

describe('buildSessionCannedEntries', () => {
  it('returns no entries for a task that is not a session task', () => {
    expect(buildSessionCannedEntries(sessionTask({ mode: 'replay' } as never), DATE)).toStrictEqual(
      [],
    )
  })

  it('returns no entries for a session task without a session block', () => {
    expect(
      buildSessionCannedEntries(sessionTask({ session: undefined } as never), DATE),
    ).toStrictEqual([])
  })

  it('refuses to fabricate a multi-persona canned replay', () => {
    const task = multiPersonaTask()

    expect(() => buildSessionCannedEntries(task, DATE)).toThrow(
      `canned session replay does not support multi-persona task ${task.id}; use the live runner`,
    )
  })

  it('refuses a session without recorded persona turns', () => {
    const base = sessionTask()
    const task = {
      ...base,
      session: { ...base.session, recordedPersonaTurns: undefined },
    } as ReturnType<typeof sessionTask>

    expect(() => buildSessionCannedEntries(task, DATE)).toThrow(
      `canned session replay for ${task.id} needs recordedPersonaTurns; refusing to fabricate persona output`,
    )
  })

  it('rejects a reply count that is too short or too long', () => {
    const base = sessionTask()
    const short = {
      ...base,
      session: { ...base.session, recordedPersonaTurns: ['one', 'two'] },
    } as ReturnType<typeof sessionTask>
    const long = {
      ...base,
      session: { ...base.session, recordedPersonaTurns: ['one', 'two', 'three', 'four'] },
    } as ReturnType<typeof sessionTask>

    expect(() => buildSessionCannedEntries(short, DATE)).toThrow(
      `task ${short.id} has 2 recorded persona replies, expected 3`,
    )
    expect(() => buildSessionCannedEntries(long, DATE)).toThrow(
      `task ${long.id} has 4 recorded persona replies, expected 3`,
    )
  })

  it('builds the greeting request and one request per scripted turn in order', () => {
    const task = sessionTask()
    const session = task.session as NonNullable<typeof task.session>
    const replies = session.recordedPersonaTurns as string[]
    const prompt = resolveSessionPrompt(task, DATE).prompt
    const metadata = { lang: 'en', locale: 'en', taskId: task.id }

    const entries = buildSessionCannedEntries(task, DATE)

    expect(entries).toHaveLength(3)
    expect(entries[0]?.request).toStrictEqual({
      provider: 'persona',
      model: 'canned/persona-v1',
      messages: [{ role: 'system', content: prompt.greetingSystemPrompt }],
      metadata,
    })
    expect(entries[0]?.chunks.join('')).toBe(replies[0])
    expect(entries[1]?.request.messages).toStrictEqual([
      { role: 'system', content: prompt.sessionSystemPrompt },
      { role: 'assistant', content: replies[0] },
      { role: 'user', content: session.scriptedUserTurns?.[0] },
    ])
    expect(entries[1]?.chunks.join('')).toBe(replies[1])
    expect(entries[2]?.request.messages).toStrictEqual([
      { role: 'system', content: prompt.sessionSystemPrompt },
      { role: 'assistant', content: replies[0] },
      { role: 'user', content: session.scriptedUserTurns?.[0] },
      { role: 'assistant', content: replies[1] },
      { role: 'user', content: session.scriptedUserTurns?.[1] },
    ])
    expect(entries[2]?.chunks.join('')).toBe(replies[2])
  })

  it('uses the resolved generic locale and language in a canned baseline', () => {
    const task = sessionTask({ lang: 'fr', locale: 'fr-CA', id: 'fr-ca-session-deadline-001' })

    const entries = buildSessionCannedEntries(task, DATE, 'gemma', 'generic')

    expect(entries[0]?.request.metadata).toStrictEqual({
      lang: 'fr',
      locale: 'fr-CA',
      taskId: task.id,
    })
    expect(entries[0]?.request.messages[0]?.content).toContain('Reply in French (locale fr-CA).')
  })

  it('accepts an explicit single-persona list and defaults to persona/harmony', () => {
    const base = sessionTask()
    const task = {
      ...base,
      session: { ...base.session, personaIds: ['manager'] },
    } as ReturnType<typeof sessionTask>

    expect(buildSessionCannedEntries(task, DATE)).toStrictEqual(
      buildSessionCannedEntries(task, DATE, 'harmony', 'persona'),
    )
  })
})

describe('session runner defaults and cancellation detail', () => {
  it('defaults to the Harmony prompt family for the session prompt hash', async () => {
    const defaults = await run(sessionTask(), textProvider('Okay.'))
    const explicit = await runSessionTask({
      runId: 'm2-session',
      executionId: 'exec-1',
      task: sessionTask(),
      clock: new FakeClock(0),
      provider: textProvider('Okay.'),
      wallNow: () => 0,
      currentDate: DATE,
      promptMode: 'persona',
      promptStyle: 'harmony',
    })

    expect(defaults.personaPrompts).toStrictEqual(explicit.personaPrompts)
    expect(defaults.promptHash).toBe(explicit.promptHash)
  })

  it('omits the shadow block entirely when shadow is disabled', async () => {
    const result = await run(sessionTask(), textProvider('Okay.'))

    expect('shadow' in result).toBe(false)
  })

  it('reports a timeout cancellation without a fabricated detail', async () => {
    const task = sessionTask()
    const clock = new FakeClock(0)
    const provider: CompletionProvider = {
      kind: 'live',
      label: 'slow',
      async *complete() {
        yield { text: 'Partial', done: false }
        await clock.advance(60_001)
        yield { text: ' text. Next', done: false }
      },
    }

    const error = await runSessionTask({
      runId: 'run-timeout',
      executionId: 'exec-timeout',
      task,
      clock,
      provider,
      wallNow: () => 0,
      currentDate: DATE,
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ProviderUnavailableError)
    expect((error as Error).message).toBe(
      `session ${task.id} ended a turn with "timeout"; a failed model call is never a pass`,
    )
  })
})

describe('simulated-user session loop with async Director', () => {
  function simulatedTask(maxTurns = 4) {
    const base = sessionTask()
    return {
      ...base,
      session: {
        personaId: base.session!.personaId,
        personaVersion: base.session!.personaVersion,
        scenarioId: base.session!.scenarioId,
        scenarioVersion: base.session!.scenarioVersion,
        simulatedUser: {
          profile: 'cooperative-b2' as const,
          model: 'canned-user',
          seed: 101,
          maxTurns,
        },
      },
    }
  }

  function directorWiring(
    decide: SessionDirectorPort<unknown>['decide'],
    deadlineMs = 100,
  ): SessionDirectorWiring {
    return {
      director: { modelId: 'canned-director', decide },
      phases: [
        {
          id: 'opening_pushback',
          goal: 'Protect schedule',
          resistance: 'Ask why two days are needed',
          exitSignal: 'Concrete reason given',
        },
        {
          id: 'wrap_up',
          goal: 'Confirm plan',
          resistance: 'Require exact dates',
          exitSignal: 'Friday and Monday confirmed',
        },
      ],
      buildInput: (ctx) => ctx,
      renderCue: (stage) => (stage.cue === 'neutral' ? '' : `Director cue: ${stage.cue}`),
      deadlineMs,
    }
  }

  it('runs a simulated learner with wrap_up_next natural closure and clean Bucket A isolation', async () => {
    let ticks = 1_000
    const wallNow = (): number => {
      ticks += 25
      return ticks
    }
    const learnerTurns = [
      'The vendor data slipped, can we do Monday?',
      'Yes, headline numbers Friday noon and full deck Monday afternoon.',
      'Extra turn should never send after wrap_up_next',
    ]
    let learnerIndex = 0
    const simulatedUserProvider: CompletionProvider = {
      kind: 'canned',
      label: 'canned-user',
      async *complete() {
        const text = learnerTurns[learnerIndex] ?? 'Done.'
        learnerIndex += 1
        yield { text, done: true }
      },
    }

    let turnCalls = 0
    const result = await runSessionTask({
      runId: 'v1-sim',
      executionId: 'exec-sim-1',
      task: simulatedTask(5),
      clock: new FakeClock(0),
      provider: textProvider('That works for me.'),
      simulatedUserProvider,
      director: directorWiring(async () => {
        turnCalls += 1
        if (turnCalls === 1) {
          return {
            speaker: 'manager',
            nextPhase: 'wrap_up',
            cue: 'wrap_up',
            closure: 'wrap_up_next',
          }
        }
        return { speaker: 'manager', cue: 'neutral', closure: 'none' }
      }),
      wallNow,
      currentDate: DATE,
    })

    expect(result.v1Diagnostics).toMatchObject({
      scenarioId: 'request-deadline-extension',
      openingCrossScenarioLeaks: [],
      hotPathDirectorBlocks: 0,
      bucketAIsolated: true,
      endedBy: 'wrap_up',
      learnerTurns: 2,
      directorDecisions: 1,
      directorFallbacks: 0,
    })
    expect(result.records.at(-1)?.kind).toBe('session.completed')
    expect((result.records.at(-1)?.payload as { reason?: unknown }).reason).toBe('wrap_up')
  })

  it('aborts an in-flight learner call cleanly when background already_closed arrives', async () => {
    let callCount = 0
    let secondTurnAborted = false
    const simulatedUserProvider: CompletionProvider = {
      kind: 'live',
      label: 'slow-learner',
      async *complete(_req, opts) {
        callCount += 1
        if (callCount === 1) {
          yield { text: 'Friday noon and Monday afternoon work great.', done: true }
          return
        }
        await new Promise<void>((_, reject) => {
          opts?.signal?.addEventListener(
            'abort',
            () => {
              secondTurnAborted = true
              reject(new Error('aborted'))
            },
            { once: true },
          )
        })
      },
    }

    let now = 5_000
    const result = await runSessionTask({
      runId: 'v1-sim-close',
      executionId: 'exec-sim-2',
      task: simulatedTask(5),
      clock: new FakeClock(0),
      provider: textProvider('Sounds good.'),
      simulatedUserProvider,
      director: directorWiring(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15))
        return {
          speaker: 'manager',
          nextPhase: 'wrap_up',
          cue: 'wrap_up',
          closure: 'already_closed',
        }
      }),
      wallNow: () => {
        now += 10
        return now
      },
      currentDate: DATE,
    })

    expect(secondTurnAborted).toBe(true)
    expect(result.v1Diagnostics?.endedBy).toBe('wrap_up')
    expect(result.v1Diagnostics?.learnerTurns).toBe(1)
  })

  it('stops cleanly at maxTurns when Director never closes and enforces simulated guards', async () => {
    const simulatedUserProvider: CompletionProvider = {
      kind: 'canned',
      label: 'canned-user',
      async *complete() {
        yield { text: 'Still checking numbers.', done: true }
      },
    }

    const capped = await runSessionTask({
      runId: 'v1-sim-cap',
      executionId: 'exec-sim-3',
      task: simulatedTask(2),
      clock: new FakeClock(0),
      provider: textProvider('Keep me posted.'),
      simulatedUserProvider,
      director: directorWiring(async () => ({
        speaker: 'manager',
        cue: 'probe',
        closure: 'none',
      })),
      wallNow: () => 1000,
      currentDate: DATE,
    })

    expect(capped.v1Diagnostics?.endedBy).toBe('max_turns')
    expect(capped.v1Diagnostics?.learnerTurns).toBe(2)

    await expect(
      runSessionTask({
        runId: 'v1-missing-sim',
        executionId: 'exec-sim-4',
        task: simulatedTask(2),
        clock: new FakeClock(0),
        provider: textProvider('Hi.'),
        wallNow: () => 0,
        currentDate: DATE,
      }),
    ).rejects.toThrow(
      `simulated-user session task ${simulatedTask(2).id} requires simulatedUserProvider`,
    )

    const multiSim = {
      ...multiPersonaTask(),
      session: {
        ...multiPersonaTask().session!,
        simulatedUser: simulatedTask(2).session.simulatedUser,
      },
    }
    await expect(
      runSessionTask({
        runId: 'v1-multi-sim',
        executionId: 'exec-sim-5',
        task: multiSim,
        clock: new FakeClock(0),
        provider: textProvider('Hi.'),
        simulatedUserProvider,
        wallNow: () => 0,
        currentDate: DATE,
      }),
    ).rejects.toThrow(`simulated-user session task ${multiSim.id} supports only one persona`)
  })

  it('forwards wall clock, async greeting settlement, outer abort listener cleanup, and scripted post-loop drain', async () => {
    const delayedPersonaProvider: CompletionProvider = {
      kind: 'live',
      label: 'slow-persona',
      async *complete() {
        await new Promise((resolve) => setTimeout(resolve, 10))
        yield { text: 'Let us discuss the Q3 report deadline.', done: true }
      },
    }
    const outerController = new AbortController()
    const addListener = vi.spyOn(outerController.signal, 'addEventListener')
    const removeListener = vi.spyOn(outerController.signal, 'removeEventListener')
    let simWall = 5_000
    const simulatedUserProvider: CompletionProvider = {
      kind: 'canned',
      label: 'canned-user',
      async *complete(request) {
        if (request.messages.some((m) => m.role === 'user')) {
          yield { text: 'Thank you.', done: true }
          return
        }
        yield { text: 'Could I have until Friday?', done: true }
      },
    }

    const simResult = await runSessionTask({
      runId: 'v1-wall',
      executionId: 'exec-wall',
      task: simulatedTask(1),
      clock: new FakeClock(0),
      provider: delayedPersonaProvider,
      simulatedUserProvider,
      director: directorWiring(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return { speaker: 'manager', cue: 'wrap_up', closure: 'already_closed' }
      }),
      wallNow: () => {
        simWall += 5
        return simWall
      },
      currentDate: DATE,
      signal: outerController.signal,
    })

    expect(addListener).toHaveBeenCalledTimes(2)
    expect(addListener).toHaveBeenNthCalledWith(1, 'abort', expect.any(Function), { once: true })
    expect(removeListener).toHaveBeenCalledTimes(2)
    expect(removeListener).toHaveBeenNthCalledWith(1, 'abort', expect.any(Function))
    expect(removeListener).toHaveBeenNthCalledWith(2, 'abort', expect.any(Function))
    expect(simResult.records[0]?.tSim).toBeLessThan(100)
    expect(simResult.v1Diagnostics?.endedBy).toBe('wrap_up')

    const baseScripted = sessionTask()
    const twoTurnTask = {
      ...baseScripted,
      session: { ...baseScripted.session!, scriptedUserTurns: ['Turn one.', 'Turn two.'] },
    }
    const scriptedMidClose = await runSessionTask({
      runId: 'v1-scripted-close',
      executionId: 'exec-scripted-close',
      task: twoTurnTask,
      clock: new FakeClock(0),
      provider: textProvider('We will discuss the Q3 report.'),
      director: directorWiring(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return { speaker: 'manager', cue: 'wrap_up', closure: 'none' }
      }),
      wallNow: () => 0,
      currentDate: DATE,
    })
    expect(scriptedMidClose.v1Diagnostics?.directorDecisions).toBe(1)
    expect(scriptedMidClose.v1Diagnostics?.directorStaleDropped).toBe(1)

    const scriptedEarlyStop = await runSessionTask({
      runId: 'v1-scripted-early',
      executionId: 'exec-scripted-early',
      task: twoTurnTask,
      clock: new FakeClock(0),
      provider: textProvider('We will discuss the Q3 report.'),
      director: directorWiring(async () => ({
        speaker: 'manager',
        cue: 'wrap_up',
        closure: 'already_closed',
      })),
      wallNow: () => 0,
      currentDate: DATE,
    })
    expect(scriptedEarlyStop.v1Diagnostics?.learnerTurns).toBeLessThanOrEqual(2)

    const abortController = new AbortController()
    await expect(
      runSessionTask({
        runId: 'v1-outer-abort',
        executionId: 'exec-outer-abort',
        task: simulatedTask(3),
        clock: new FakeClock(0),
        provider: textProvider('Let us talk about the report.'),
        simulatedUserProvider: {
          kind: 'live',
          label: 'blocking-sim',
          async *complete(_req, opts) {
            setTimeout(() => abortController.abort(), 5)
            await new Promise<void>((_resolve, reject) => {
              opts?.signal?.addEventListener('abort', () => reject(new Error('outer aborted')), {
                once: true,
              })
            })
            yield { text: 'unreachable', done: true }
          },
        },
        wallNow: () => 0,
        currentDate: DATE,
        signal: abortController.signal,
      }),
    ).rejects.toThrow()

    // Outer abort while a persona reply is pending interrupts the driver and settles promptly.
    const personaAbortController = new AbortController()
    let personaAborted = false
    await expect(
      runSessionTask({
        runId: 'v1-persona-abort',
        executionId: 'exec-persona-abort',
        task: simulatedTask(3),
        clock: new FakeClock(0),
        provider: {
          kind: 'live',
          label: 'hanging-persona',
          async *complete(_req, opts) {
            setTimeout(() => personaAbortController.abort(), 5)
            await new Promise<void>((_resolve, reject) => {
              opts?.signal?.addEventListener(
                'abort',
                () => {
                  personaAborted = true
                  reject(new Error('persona interrupted'))
                },
                { once: true },
              )
            })
            yield { text: 'never', done: true }
          },
        },
        simulatedUserProvider: textProvider('unreachable'),
        wallNow: () => 0,
        currentDate: DATE,
        signal: personaAbortController.signal,
      }),
    ).rejects.toThrow()
    expect(personaAborted).toBe(true)

    // persona.response.cancelled stops runSimulatedTurnLoop immediately with 0 subsequent learner calls.
    let failPersonaCall = 0
    let learnerCallsAfterGreetingFail = 0
    await expect(
      runSessionTask({
        runId: 'v1-cancel-fast-fail',
        executionId: 'exec-cancel-fast',
        task: simulatedTask(5),
        clock: new FakeClock(0),
        provider: {
          kind: 'live',
          label: 'failing-persona',
          async *complete() {
            failPersonaCall += 1
            if (failPersonaCall === 1) {
              yield { text: 'How is the report going?', done: true }
              return
            }
            throw new Error('upstream 503')
          },
        },
        simulatedUserProvider: {
          kind: 'live',
          label: 'counting-learner',
          async *complete() {
            learnerCallsAfterGreetingFail += 1
            yield { text: 'Can I send headline numbers Friday?', done: true }
          },
        },
        director: directorWiring(async () => {
          throw new Error('director should not drain after response cancellation')
        }, 1_000),
        wallNow: () => 0,
        currentDate: DATE,
      }),
    ).rejects.toThrow('ended a turn with "provider_failure"')
    expect(learnerCallsAfterGreetingFail).toBe(1)

    const multiResult = await run(multiPersonaTask(), textProvider('Noted.'))
    expect('v1Diagnostics' in multiResult).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { HarnessConfigError, type TaskEntry } from '@rp/eval-harness'
import type { DirectorInput, DirectorPort } from '@rp/director'
import { LIVEKIT_INFERENCE_DEFAULT_BASE_URL } from '@rp/pipeline'
import { createDirectorFactory } from './director-factory.js'

function sessionTask(overrides: Partial<TaskEntry['session']> = {}): TaskEntry {
  return {
    id: 'en-deadline-coop',
    lang: 'en',
    locale: 'en',
    mode: 'session',
    domain: 'workplace',
    scenarioType: 'request-deadline-extension',
    cefrBand: 'B1',
    speakerId: 's1',
    split: 'calibration',
    provenance: { source: 'synthetic' },
    consentScope: 'synthetic-no-consent-required',
    annotationVersions: { rubric: 'v1' },
    content: { scenarioBrief: 'Ask for two more days', turns: [] },
    session: {
      personaId: 'manager',
      personaVersion: '1.0.0',
      scenarioId: 'request-deadline-extension',
      scenarioVersion: '1.0.0',
      scriptedUserTurns: ['Can I have two days?'],
      ...overrides,
    },
  } as TaskEntry
}

describe('createDirectorFactory', () => {
  it('requires LiveKit credentials in livekit mode and passes configured options cleanly', async () => {
    expect(() =>
      createDirectorFactory({
        config: { mode: 'livekit', model: 'google/gemma-4-31b-it' },
        env: {},
      }),
    ).toThrow(HarnessConfigError)

    expect(() =>
      createDirectorFactory({
        config: { mode: 'livekit', model: 'google/gemma-4-31b-it' },
        env: { LIVEKIT_API_KEY: 'lk-key' },
      }),
    ).toThrow(/LIVEKIT_API_SECRET/)

    const captured: unknown[] = []
    const fakePort: DirectorPort = {
      modelId: 'google/gemma-4-31b-it',
      async decide() {
        return { speaker: 'manager', cue: 'probe', closure: 'none' }
      },
    }
    let calls = 0
    const factory = createDirectorFactory({
      config: {
        mode: 'livekit',
        model: 'google/gemma-4-31b-it',
        deadlineMs: 1500,
        responseFormat: 'json_object',
      },
      env: {
        LIVEKIT_API_KEY: '  lk-key  ',
        LIVEKIT_API_SECRET: '  lk-sec  ',
      },
      createDirector: (opts) => {
        calls += 1
        captured.push(opts)
        return { ...fakePort }
      },
    })

    expect(calls).toBe(0)
    const wiring = factory(sessionTask())
    const wiringSecond = factory(sessionTask())
    expect(calls).toBe(2)
    expect(wiringSecond?.director).not.toBe(wiring?.director)
    expect(captured).toStrictEqual([
      {
        apiKey: 'lk-key',
        apiSecret: 'lk-sec',
        model: 'google/gemma-4-31b-it',
        baseUrl: LIVEKIT_INFERENCE_DEFAULT_BASE_URL,
        deadlineMs: 1500,
        responseFormat: 'json_object',
      },
      {
        apiKey: 'lk-key',
        apiSecret: 'lk-sec',
        model: 'google/gemma-4-31b-it',
        baseUrl: LIVEKIT_INFERENCE_DEFAULT_BASE_URL,
        deadlineMs: 1500,
        responseFormat: 'json_object',
      },
    ])
    expect(wiring).toBeDefined()
    expect(wiring!.deadlineMs).toBe(1500)
    expect(wiring!.phases.length).toBeGreaterThanOrEqual(2)

    const input = wiring!.buildInput({
      messages: [
        { role: 'assistant', content: 'Morning.' },
        { role: 'user', content: 'Can we move Friday?' },
      ],
      phase: wiring!.phases[0],
      phases: wiring!.phases,
      turnNumber: 1,
      maxTurns: 7,
    }) as DirectorInput
    expect(input.currentPhase).toBe(wiring!.phases[0]!.id)
    expect(input.exitSignal).toBe(wiring!.phases[0]!.exitSignal)
    expect(input.eligiblePersonas).toStrictEqual(['manager'])
    expect(input.recentTurns).toHaveLength(2)
    const renderedCue = wiring!.renderCue({
      phase: wiring!.phases[0],
      cue: 'probe',
      cueNote: undefined,
      closure: 'none',
    })
    expect(renderedCue).toContain('TURN STAGE')
    expect(renderedCue).toContain('Ask one concrete question')
  })

  it('builds a canned callback director and skips multi-persona, non-session or phase-less tasks', async () => {
    const factory = createDirectorFactory({
      config: { mode: 'canned', model: 'canned-director' },
      env: {},
    })

    const wiring = factory(sessionTask())
    expect(wiring?.director.modelId).toBe('canned-director')
    const decision = await wiring!.director.decide(
      wiring!.buildInput({
        messages: [],
        phase: undefined,
        phases: wiring!.phases,
        turnNumber: 1,
        maxTurns: 4,
      }),
      { signal: new AbortController().signal },
    )
    expect(decision).toStrictEqual({ speaker: 'manager', cue: 'neutral', closure: 'none' })

    expect(factory({ ...sessionTask(), mode: 'replay' } as TaskEntry)).toBeUndefined()
    expect(factory(sessionTask({ personaIds: ['manager', 'peer'] }))).toBeUndefined()
    // post-demo-handover has no phases? Or standup-scope-change? Let's test no-phase task if applicable:
    const flatTask = sessionTask({ scenarioId: 'standup-scope-change' })
    expect(factory(flatTask)).toBeUndefined()
  })
})

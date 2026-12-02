import {
  TRANSCRIPT_SCHEMA_VERSION,
  type TextModelMessage,
  type TranscriptRecord,
} from '@rp/session-core'
import { describe, expect, it } from 'vitest'
import type { TrialRecord } from './grader.js'
import {
  FORBIDDEN_OPENING_NOUNS_BY_SCENARIO,
  aggregateV1Metrics,
  appendV1Invariants,
  checkBucketAIsolation,
  computeTrialV1Metrics,
  findCrossScenarioLeaks,
  findHotPathDirectorBlocks,
  nearestRankPercentile,
  type TrialV1Diagnostics,
} from './v1-invariants.js'

function rec(
  seq: number,
  tSim: number,
  kind: TranscriptRecord['kind'],
  payload: Record<string, unknown>,
  contentClass: 'restricted' | 'contentFree' = 'restricted',
): TranscriptRecord {
  return {
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    runId: 'run-1',
    executionId: 'exec-1',
    seq,
    tSim,
    tWall: tSim,
    kind,
    contentClass,
    payload,
  }
}

function msg(role: TextModelMessage['role'], content: string): TextModelMessage {
  return { role, content }
}

function okTrial(diagnostics: TrialV1Diagnostics, ok = true): TrialRecord {
  return {
    round: 0,
    taskId: 'task-1',
    lang: 'en',
    ok,
    records: [],
    violations: [],
    schemaValid: true,
    sequenceValid: true,
    contentClassValid: true,
    providerOutage: false,
    v1Diagnostics: diagnostics,
  }
}

describe('findCrossScenarioLeaks', () => {
  it('detects case-insensitive word-boundary leaks for registered scenarios', () => {
    expect(Object.keys(FORBIDDEN_OPENING_NOUNS_BY_SCENARIO)).toStrictEqual([
      'request-deadline-extension',
      'decline-meeting-invitation',
      'clarify-task-in-standup',
    ])

    expect(
      findCrossScenarioLeaks(
        'request-deadline-extension',
        'Hi! How is PAY-214 and the Ticket going before stand-up?',
      ),
    ).toStrictEqual(['pay-214', 'stand-up', 'ticket'])

    expect(
      findCrossScenarioLeaks(
        'request-deadline-extension',
        'Hi Alex, thanks for meeting with me about the report.',
      ),
    ).toEqual([])
    expect(
      findCrossScenarioLeaks(
        'decline-meeting-invitation',
        'Good morning! Need quarterly report sales figures?',
      ),
    ).toEqual(['quarterly', 'quarterly report', 'report', 'sales figures'])
    expect(
      findCrossScenarioLeaks(
        'clarify-task-in-standup',
        'Hey, ready to confirm tomorrow at 9 on the Client Call?',
      ),
    ).toEqual(['client call', 'tomorrow at 9'])
  })

  it('respects word boundaries and handles unknown scenario ids or empty openings', () => {
    expect(
      findCrossScenarioLeaks('request-deadline-extension', 'Standupmanship is not a term'),
    ).toEqual([])
    expect(findCrossScenarioLeaks('unknown-scenario', 'design review budget')).toEqual([])
    expect(findCrossScenarioLeaks('request-deadline-extension', '')).toEqual([])
  })
})

describe('checkBucketAIsolation', () => {
  const greetingMsgs = [msg('system', 'Greeting persona card')]

  it('passes when captured messages match greetingInstructions and exclude Bucket B and phases', () => {
    expect(
      checkBucketAIsolation({
        capturedGreetingMessages: greetingMsgs,
        expectedGreetingMessages: greetingMsgs,
        sessionPackText: 'Full scenario session pack',
        greetingPackText: 'Greeting persona card',
        forbiddenPhaseFragments: ['Push back hard on timeline', 'learner gives concrete date'],
      }),
    ).toStrictEqual({ ok: true })
  })

  it('fails when greeting request is missing or differs from expected Bucket A', () => {
    expect(
      checkBucketAIsolation({
        capturedGreetingMessages: undefined,
        expectedGreetingMessages: greetingMsgs,
        sessionPackText: 'Full session',
        greetingPackText: 'Greeting persona card',
        forbiddenPhaseFragments: [],
      }),
    ).toStrictEqual({ ok: false, detail: 'greeting request was not captured' })

    expect(
      checkBucketAIsolation({
        capturedGreetingMessages: [msg('system', 'Greeting'), msg('user', 'extra')],
        expectedGreetingMessages: greetingMsgs,
        sessionPackText: 'Full session',
        greetingPackText: 'Greeting',
        forbiddenPhaseFragments: [],
      }),
    ).toStrictEqual({
      ok: false,
      detail: 'greeting wire messages differed from Bucket A greetingInstructions',
    })
  })

  it('fails when Bucket B sessionPack or phase resistance/exitSignal leaks into greeting', () => {
    const leakedSession = 'Greeting persona card\nFull scenario session pack'
    expect(
      checkBucketAIsolation({
        capturedGreetingMessages: [msg('system', leakedSession)],
        expectedGreetingMessages: [msg('system', leakedSession)],
        sessionPackText: 'Full scenario session pack',
        greetingPackText: 'Greeting persona card',
        forbiddenPhaseFragments: [],
      }),
    ).toStrictEqual({ ok: false, detail: 'greeting request contained Bucket B sessionPack' })

    const leakedPhase = 'Greeting with hidden exitSignal: concrete new date'
    expect(
      checkBucketAIsolation({
        capturedGreetingMessages: [msg('system', leakedPhase)],
        expectedGreetingMessages: [msg('system', leakedPhase)],
        sessionPackText: 'Other session pack',
        greetingPackText: leakedPhase,
        forbiddenPhaseFragments: ['', '   ', 'concrete new date'],
      }),
    ).toStrictEqual({
      ok: false,
      detail: 'greeting request contained scenario phase resistance/exitSignal',
    })
  })
})

describe('findHotPathDirectorBlocks', () => {
  it('returns 0 when decisions run asynchronously after committed learner replies', () => {
    const records: TranscriptRecord[] = [
      rec(0, 0, 'session.started', {}),
      rec(1, 5, 'persona.response.started', { grantId: 'g1' }, 'contentFree'),
      rec(2, 100, 'persona.response.committed', { grantId: 'g1', text: 'Hey!' }),
      rec(3, 150, 'user.utterance.committed', { text: 'Can I move the deadline?' }),
      rec(4, 151, 'persona.response.started', { grantId: 'g2' }, 'contentFree'),
      rec(5, 300, 'persona.response.committed', { grantId: 'g2', text: 'What date works?' }),
      rec(6, 420, 'director.decision', {
        phase: 'opening_pushback',
        cue: 'push_back',
        closure: 'none',
        latencyMs: 120,
        modelId: 'gemma',
      }),
      // Next turn arrives while turn 2's Director call is still in flight -> stale_dropped during active reply is NOT a block.
      rec(7, 500, 'user.utterance.committed', { text: 'Friday?' }),
      rec(8, 501, 'persona.response.started', { grantId: 'g3' }, 'contentFree'),
      rec(9, 550, 'director.fallback', { reason: 'stale_dropped', latencyMs: 49 }, 'contentFree'),
      rec(10, 700, 'persona.response.committed', { grantId: 'g3', text: 'Friday works.' }),
    ]

    expect(findHotPathDirectorBlocks(records)).toBe(0)
  })

  it('flags Director decisions before a learner reply commits, during dispatch, or during active reply', () => {
    const preLearner = [
      rec(0, 0, 'session.started', {}),
      rec(1, 10, 'director.decision', {
        cue: 'neutral',
        closure: 'none',
        latencyMs: 10,
        modelId: 'm',
      }),
    ]
    expect(findHotPathDirectorBlocks(preLearner)).toBe(1)

    const duringDispatch = [
      rec(0, 0, 'session.started', {}),
      rec(1, 5, 'persona.response.started', { grantId: 'g1' }, 'contentFree'),
      rec(2, 50, 'persona.response.committed', { grantId: 'g1', text: 'Hi' }),
      rec(3, 100, 'user.utterance.committed', { text: 'Turn 1' }),
      rec(4, 110, 'director.decision', {
        cue: 'probe',
        closure: 'none',
        latencyMs: 10,
        modelId: 'm',
      }),
      rec(5, 120, 'persona.response.started', { grantId: 'g2' }, 'contentFree'),
      rec(6, 200, 'persona.response.committed', { grantId: 'g2', text: 'Sure' }),
      // Timeout during an active reply after turn 1 committed IS a block; stale_dropped during dispatch or active reply is NOT.
      rec(7, 250, 'user.utterance.committed', { text: 'Turn 2' }),
      rec(8, 250, 'director.fallback', { reason: 'stale_dropped', latencyMs: 30 }, 'contentFree'),
      rec(9, 251, 'persona.response.started', { grantId: 'g3' }, 'contentFree'),
      rec(10, 260, 'director.fallback', { reason: 'timeout', latencyMs: 2000 }, 'contentFree'),
      rec(11, 270, 'director.decision', {
        cue: 'concede',
        closure: 'none',
        latencyMs: 50,
        modelId: 'm',
      }),
      rec(
        12,
        300,
        'persona.response.cancelled',
        { grantId: 'g3', reason: 'barge_in' },
        'contentFree',
      ),
    ]
    expect(findHotPathDirectorBlocks(duringDispatch)).toBe(3)

    const staleBeforeLearner = [
      rec(0, 0, 'session.started', {}),
      rec(1, 5, 'director.fallback', { reason: 'stale_dropped', latencyMs: 10 }, 'contentFree'),
    ]
    expect(findHotPathDirectorBlocks(staleBeforeLearner)).toBe(1)

    const timeoutDuringDispatch = [
      rec(0, 0, 'session.started', {}),
      rec(1, 5, 'persona.response.started', { grantId: 'g1' }, 'contentFree'),
      rec(2, 50, 'persona.response.committed', { grantId: 'g1', text: 'Hi' }),
      rec(3, 100, 'user.utterance.committed', { text: 'Turn 1' }),
      rec(4, 110, 'director.fallback', { reason: 'timeout', latencyMs: 2000 }, 'contentFree'),
      rec(5, 120, 'persona.response.started', { grantId: 'g2' }, 'contentFree'),
      rec(6, 200, 'persona.response.committed', { grantId: 'g2', text: 'Sure' }),
    ]
    expect(findHotPathDirectorBlocks(timeoutDuringDispatch)).toBe(1)
  })
})

describe('computeTrialV1Metrics and nearestRankPercentile / aggregateV1Metrics', () => {
  it('computes greeting text proxy latencies, closure reason, and director stats', () => {
    const records: TranscriptRecord[] = [
      rec(0, 100, 'session.started', {}),
      rec(1, 140, 'persona.response.started', { grantId: 'g1' }, 'contentFree'),
      rec(2, 260, 'persona.response.chunk', { grantId: 'g1', text: 'Hi ', sequence: 0 }),
      rec(3, 300, 'persona.response.chunk', { grantId: 'g1', text: 'there!', sequence: 1 }),
      rec(4, 310, 'persona.response.committed', { grantId: 'g1', text: 'Hi there!' }),
      rec(5, 500, 'user.utterance.committed', { text: 'Can I push this to Friday?' }),
      rec(6, 510, 'persona.response.started', { grantId: 'g2' }, 'contentFree'),
      rec(7, 700, 'persona.response.committed', { grantId: 'g2', text: 'Friday works.' }),
      rec(8, 850, 'director.decision', {
        phase: 'wrap_up',
        cue: 'wrap_up',
        closure: 'wrap_up_next',
        latencyMs: 150,
        modelId: 'gemma',
      }),
      rec(9, 900, 'director.fallback', { reason: 'stale_dropped', latencyMs: 40 }, 'contentFree'),
      rec(10, 950, 'director.fallback', { reason: 'timeout', latencyMs: 2000 }, 'contentFree'),
      rec(11, 1000, 'session.completed', { reason: 'wrap_up' }, 'contentFree'),
    ]

    const diagnostics = computeTrialV1Metrics({
      scenarioId: 'request-deadline-extension',
      records,
      bucketAIsolation: { ok: true },
    })

    expect(diagnostics).toStrictEqual({
      scenarioId: 'request-deadline-extension',
      openingCrossScenarioLeaks: [],
      hotPathDirectorBlocks: 0,
      bucketAIsolated: true,
      endedBy: 'wrap_up',
      learnerTurns: 1,
      greetingTextProxyStartedMs: 40,
      greetingTextProxyFirstChunkMs: 120,
      greetingTextProxySessionToFirstChunkMs: 160,
      directorDecisions: 1,
      directorFallbacks: 2,
      directorErrors: 1,
      directorStaleDropped: 1,
      directorLatenciesMs: [150],
    })
  })

  it('falls back to committed timestamp if no chunk event exists and tracks max_turns endings', () => {
    const records: TranscriptRecord[] = [
      rec(0, 10, 'session.started', {}),
      rec(1, 20, 'persona.response.started', { grantId: 'g1' }, 'contentFree'),
      rec(2, 95, 'persona.response.committed', {
        grantId: 'g1',
        text: 'Welcome to standup!',
      }),
      rec(3, 150, 'session.completed', {}, 'contentFree'),
    ]

    const diagnostics = computeTrialV1Metrics({
      scenarioId: 'request-deadline-extension',
      records,
      bucketAIsolation: { ok: false, detail: 'missing greeting' },
    })

    expect(diagnostics.openingCrossScenarioLeaks).toStrictEqual(['standup'])
    expect(diagnostics.endedBy).toBe('max_turns')
    expect(diagnostics.bucketAIsolated).toBe(false)
    expect(diagnostics.bucketAIsolationDetail).toBe('missing greeting')
    expect(diagnostics.greetingTextProxyStartedMs).toBe(10)
    expect(diagnostics.greetingTextProxyFirstChunkMs).toBe(75)
    expect(diagnostics.greetingTextProxySessionToFirstChunkMs).toBe(85)
  })

  it('computes nearest-rank percentiles and aggregates only completed V1 trials', () => {
    expect(nearestRankPercentile([], 95)).toBe(0)
    expect(nearestRankPercentile([500, 100, 300, 200, 400], 50)).toBe(300)
    expect(nearestRankPercentile([500, 100, 300, 200, 400], 95)).toBe(500)

    const metrics = aggregateV1Metrics([
      okTrial({
        scenarioId: 'request-deadline-extension',
        openingCrossScenarioLeaks: [],
        hotPathDirectorBlocks: 0,
        bucketAIsolated: true,
        endedBy: 'wrap_up',
        learnerTurns: 4,
        greetingTextProxyStartedMs: 10,
        greetingTextProxyFirstChunkMs: 100,
        greetingTextProxySessionToFirstChunkMs: 110,
        directorDecisions: 3,
        directorFallbacks: 1,
        directorErrors: 1,
        directorStaleDropped: 0,
        directorLatenciesMs: [100, 200, 400, 2000],
      }),
      okTrial({
        scenarioId: 'decline-meeting-invitation',
        openingCrossScenarioLeaks: ['budget'],
        hotPathDirectorBlocks: 1,
        bucketAIsolated: false,
        endedBy: 'max_turns',
        learnerTurns: 6,
        greetingTextProxyStartedMs: 30,
        greetingTextProxyFirstChunkMs: 300,
        greetingTextProxySessionToFirstChunkMs: 330,
        directorDecisions: 1,
        directorFallbacks: 1,
        directorErrors: 0,
        directorStaleDropped: 1,
        directorLatenciesMs: [50, 150],
      }),
      okTrial(
        {
          scenarioId: 'ignored',
          openingCrossScenarioLeaks: ['q3'],
          hotPathDirectorBlocks: 99,
          bucketAIsolated: false,
          endedBy: 'max_turns',
          learnerTurns: 99,
          directorDecisions: 99,
          directorFallbacks: 99,
          directorErrors: 99,
          directorStaleDropped: 99,
          directorLatenciesMs: [9999],
        },
        false,
      ),
    ])

    expect(metrics).toStrictEqual({
      'opening.cross_scenario_leak_count': 1,
      'director.hot_path_blocking_count': 1,
      'greeting.bucket_a_isolation': 0,
      'session.completed_cleanly_rate': 0.5,
      'session.max_turn_cap_rate': 0.5,
      'session.turns_mean': 5,
      'greeting.text_proxy_started_p50_ms': 10,
      'greeting.text_proxy_started_p95_ms': 30,
      'greeting.text_proxy_first_chunk_p50_ms': 100,
      'greeting.text_proxy_first_chunk_p95_ms': 300,
      'greeting.text_proxy_session_to_first_chunk_p50_ms': 110,
      'greeting.text_proxy_session_to_first_chunk_p95_ms': 330,
      'director.decisions_count': 4,
      'director.fallback_count': 2,
      'director.fallback_rate': 2 / 6,
      'director.error_rate': 1 / 6,
      'director.stale_dropped_rate': 1 / 6,
      'director.latency_p50_ms': 150,
      'director.latency_p95_ms': 2000,
    })

    expect(aggregateV1Metrics([])['greeting.bucket_a_isolation']).toBe(0)
    expect(aggregateV1Metrics([])['session.completed_cleanly_rate']).toBe(0)

    const emitted: { id: string; ok: boolean; detail: string }[] = []
    appendV1Invariants([], true, 'no completed trials', (id, ok, detail) => {
      emitted.push({ id, ok, detail })
    })
    expect(emitted).toStrictEqual([
      { id: 'opening.no_cross_scenario_leak', ok: false, detail: 'no completed trials' },
      { id: 'director.no_hot_path_blocking', ok: false, detail: 'no completed trials' },
      { id: 'greeting.bucket_a_isolated', ok: false, detail: 'no completed trials' },
    ])
  })
})

import { describe, expect, it } from 'vitest'
import {
  TRANSCRIPT_SCHEMA_VERSION,
  expectedContentClass,
  type SessionEventName,
  type TranscriptRecord,
} from '@rp/session-core'
import type { EvaluationRun, TrialTranscriptFile } from '../runner/runner.js'
import type { TaskEntry } from '../tasks/schema.js'
import { buildV1CodeFactScores } from './v1-grades.js'

function rec<Name extends SessionEventName>(
  kind: Name,
  seq: number,
  tWall: number,
  payload: Record<string, unknown>,
): TranscriptRecord {
  return {
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    runId: 'v1-test',
    executionId: 'exec-1',
    seq,
    tSim: seq * 10,
    tWall,
    kind,
    payload,
    contentClass: expectedContentClass(kind),
  }
}

function makeTask(overrides: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id: 'task-1',
    lang: 'en',
    locale: 'en',
    mode: 'session',
    domain: 'workplace',
    scenarioType: 'request-deadline-extension',
    cefrBand: 'B1',
    speakerId: 'spk-1',
    split: 'calibration',
    provenance: { source: 'synthetic' },
    consentScope: 'synthetic-no-consent-required',
    annotationVersions: {
      rubric: 'v1-1on1-naturalness-rubric-v1',
      annotationGuideline: 'm2-annotation-guideline-v1',
    },
    content: { scenarioBrief: 'Ask for extension', turns: [] },
    session: {
      personaId: 'manager',
      personaVersion: '1.0.0',
      scenarioId: 'request-deadline-extension',
      scenarioVersion: '1.0.0',
      scriptedUserTurns: ['Can we extend?'],
    },
    ...overrides,
  } as TaskEntry
}

function makeExecution(overrides: Partial<EvaluationRun> = {}): EvaluationRun {
  return {
    result: {
      schemaVersion: '3.0.0',
      runId: 'v1-test',
      suite: 'v1-test',
      purpose: 'diagnostic',
      startedAt: '2026-12-01T00:00:00Z',
      finishedAt: '2026-12-01T00:00:01Z',
      manifestHash: 'a'.repeat(64),
      versions: { rubricVersion: 'v1', manifestSchemaVersion: '3.0.0' },
      manifest: {
        schemaVersion: '3.0.0',
        run: { runId: 'v1-test', suite: 'v1-test', purpose: 'diagnostic' },
        tasks: {
          dataset: 'synthetic-1on1-naturalness',
          version: 'v1',
          languages: ['en'],
        },
        seeds: { master: 1, algorithm: 'mulberry32' },
        grader: { id: 'deterministic-invariants', kind: 'code', version: '1.0.0' },
        rubric: { version: 'v1' },
        limits: { rounds: 1, maxFailureRate: 0 },
        target: {
          metric: 'opening.scenario_fit',
          direction: 'increase',
          minimumDetectableEffect: 0,
        },
        guardrails: [],
        invariants: ['transcript.schema_valid'],
        provider: { mode: 'canned', label: 'canned', allowLive: false },
      } as EvaluationRun['result']['manifest'],
      trials: [],
      invariants: [],
      metrics: {},
      summary: {
        requestedRounds: 1,
        attempts: 1,
        completed: 1,
        failed: 0,
        failureRate: 0,
      },
      verdict: { status: 'accepted', reasons: [] },
    } as unknown as EvaluationRun['result'],
    tasks: [],
    transcripts: [],
    gradeDetails: [],
    ...overrides,
  }
}

function makeTranscript(records: readonly TranscriptRecord[]): TrialTranscriptFile {
  return {
    round: 0,
    lang: 'en',
    taskId: 'task-1',
    relativePath: 'round-0/en/task-1.jsonl',
    jsonl: '',
    sha256: 'a'.repeat(64),
    records,
  }
}

describe('buildV1CodeFactScores', () => {
  it('returns empty for replay or non-V1 session tasks', () => {
    const emptyTranscript = makeTranscript([])
    expect(
      buildV1CodeFactScores(
        makeExecution(),
        '0:en:task-1',
        makeTask({ mode: 'replay', session: undefined }),
        emptyTranscript,
      ),
    ).toStrictEqual([])

    expect(
      buildV1CodeFactScores(makeExecution(), '0:en:task-1', makeTask(), emptyTranscript),
    ).toStrictEqual([])
  })

  it('derives V1 code facts from transcript events and manifest director when diagnostics omit them', () => {
    const baseExec = makeExecution()
    const withDirectorExec = makeExecution({
      result: {
        ...baseExec.result,
        invariants: [{ id: 'greeting.bucket_a_isolated', ok: true }],
        manifest: {
          ...baseExec.result.manifest,
          director: { mode: 'canned', model: 'canned', deadlineMs: 100 },
        },
      },
    })

    const transcriptWithFallback = makeTranscript([
      rec('session.started', 0, 100, {}),
      rec('user.utterance.committed', 1, 200, { text: 'Hi' }),
      rec('persona.response.started', 2, 210, {}),
      rec('persona.response.committed', 3, 250, { text: 'Let us look at the report.' }),
      rec('director.fallback', 4, 300, { reason: 'timeout', latencyMs: 50 }),
      rec('session.completed', 5, 400, {}),
    ])

    const facts = buildV1CodeFactScores(
      withDirectorExec,
      '0:en:task-1',
      makeTask(),
      transcriptWithFallback,
    )
    const map = new Map(facts.map((f) => [f.metric, f.value]))
    expect(map.get('greeting.bucket_a_isolation')).toBe(true)
    expect(map.get('session.ended_by_wrap_up')).toBe(false)
    expect(map.get('director.fallback_count')).toBe(1)
    expect(map.has('greeting.text_proxy_started_ms')).toBe(false)
    expect(map.has('greeting.text_proxy_first_chunk_ms')).toBe(false)
    expect(map.has('greeting.text_proxy_session_to_first_chunk_ms')).toBe(false)

    const transcriptDecisionOnly = makeTranscript([
      rec('persona.response.committed', 0, 150, { text: 'About the report.' }),
      rec('director.decision', 1, 200, {
        phase: 'wrap_up',
        cue: 'wrap_up',
        closure: 'wrap_up_next',
        latencyMs: 25,
        modelId: 'm',
      }),
      rec('session.completed', 2, 300, { reason: 'wrap_up' }),
    ])
    const noDiagExec = makeExecution()
    const decisionFacts = buildV1CodeFactScores(
      noDiagExec,
      '0:en:task-1',
      makeTask(),
      transcriptDecisionOnly,
    )
    const decisionMap = new Map(decisionFacts.map((f) => [f.metric, f.value]))
    expect(decisionMap.has('greeting.bucket_a_isolation')).toBe(false)
    expect(decisionMap.get('session.ended_by_wrap_up')).toBe(true)
    expect(decisionMap.get('director.decisions_count')).toBe(1)
  })
})

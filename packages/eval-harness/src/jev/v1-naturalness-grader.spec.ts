import {
  TRANSCRIPT_SCHEMA_VERSION,
  expectedContentClass,
  type TranscriptRecord,
} from '@rp/session-core'
import { describe, expect, it } from 'vitest'
import type { TrialRecord } from '../runner/grader.js'
import type { TaskEntry } from '../tasks/schema.js'
import { JEV_GRADER_VERSION, JEV_MODEL } from './constants.js'
import type { JevGrader, JevJudgment } from './types.js'
import {
  V1_JEV_GRADER_ID,
  V1_JEV_RUBRIC_VERSION,
  V1_JEV_THRESHOLD,
  V1_NATURALNESS_AXES,
  createV1NaturalnessGrader,
} from './v1-naturalness-grader.js'

function simulatedTask(): TaskEntry {
  return {
    id: 'en-deadline-coop',
    lang: 'en',
    locale: 'en',
    mode: 'session',
    domain: 'workplace',
    scenarioType: 'request-deadline-extension',
    cefrBand: 'B1',
    speakerId: 'syn-sim-1',
    split: 'calibration',
    provenance: { source: 'synthetic' },
    consentScope: 'synthetic-no-consent-required',
    annotationVersions: {
      rubric: V1_JEV_RUBRIC_VERSION,
      annotationGuideline: 'm2-annotation-guideline-v1',
    },
    content: { scenarioBrief: 'Ask for two more days on Q3 report.', turns: [] },
    session: {
      personaId: 'manager',
      personaVersion: '1.0.0',
      scenarioId: 'request-deadline-extension',
      scenarioVersion: '1.0.0',
      simulatedUser: {
        profile: 'cooperative-b2',
        model: 'anthropic/claude-haiku-5.5',
        seed: 101,
        maxTurns: 7,
      },
    },
  } as TaskEntry
}

function sampleRecords(): TranscriptRecord[] {
  const events = [
    {
      kind: 'session.started' as const,
      tSim: 0,
      payload: { sessionId: 's1', clockMode: 'wall', lang: 'en' },
    },
    { kind: 'persona.response.started' as const, tSim: 20, payload: { grantId: 'g1' } },
    {
      kind: 'persona.response.chunk' as const,
      tSim: 100,
      payload: { grantId: 'g1', text: 'Morning. How is Q3 going?', sequence: 0 },
    },
    {
      kind: 'persona.response.committed' as const,
      tSim: 120,
      payload: { grantId: 'g1', text: 'Morning. How is Q3 going?' },
    },
    {
      kind: 'user.utterance.committed' as const,
      tSim: 200,
      payload: { text: 'Sales numbers are late, can I send the deck Monday?' },
    },
    { kind: 'persona.response.started' as const, tSim: 210, payload: { grantId: 'g2' } },
    {
      kind: 'persona.response.committed' as const,
      tSim: 310,
      payload: { grantId: 'g2', text: 'Send headline numbers Friday noon and the rest Monday.' },
    },
    {
      kind: 'director.decision' as const,
      tSim: 450,
      payload: {
        phase: 'wrap_up',
        cue: 'wrap_up',
        closure: 'wrap_up_next',
        latencyMs: 140,
        modelId: 'google/gemma-4-31b-it',
      },
    },
    { kind: 'session.completed' as const, tSim: 900, payload: { reason: 'wrap_up' } },
  ]

  return events.map((event, seq) => ({
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    runId: 'v1-diag',
    executionId: 'exec-1',
    seq,
    tSim: event.tSim,
    tWall: event.tSim,
    kind: event.kind,
    payload: event.payload,
    contentClass: expectedContentClass(event.kind),
  }))
}

function completedTrial(): TrialRecord {
  return {
    round: 0,
    taskId: 'en-deadline-coop',
    lang: 'en',
    ok: true,
    records: sampleRecords(),
    violations: [],
    schemaValid: true,
    sequenceValid: true,
    contentClassValid: true,
    providerOutage: false,
    speech: { plainTextRate: 1, emojiCount: 0, markdownCount: 0, emptyResponses: 0 },
    v1Diagnostics: {
      scenarioId: 'request-deadline-extension',
      openingCrossScenarioLeaks: [],
      hotPathDirectorBlocks: 0,
      bucketAIsolated: true,
      endedBy: 'wrap_up',
      learnerTurns: 1,
      greetingTextProxyStartedMs: 20,
      greetingTextProxyFirstChunkMs: 80,
      greetingTextProxySessionToFirstChunkMs: 100,
      directorDecisions: 1,
      directorFallbacks: 0,
      directorErrors: 0,
      directorStaleDropped: 0,
      directorLatenciesMs: [140],
    },
    task: simulatedTask(),
  }
}

describe('createV1NaturalnessGrader', () => {
  it('grades all 5 focused noul axes with minimal per-axis state and aggregates V1 code metrics', async () => {
    const calls: JevJudgment[] = []
    const client: JevGrader = {
      async grade(judgment) {
        calls.push(judgment)
        const probByAxis: Record<string, number> = {
          'opening.scenario_fit': 0.9,
          'persona.consistency': 0.85,
          'phase.resistance_progression': 0.75,
          'closure.naturalness': 0.8,
          'response.clarity': 0.95,
        }
        const axis = judgment.metadata.id.split('-').at(-1) ?? ''
        const yes = probByAxis[axis] ?? 0.5
        return {
          ok: true,
          questionId: judgment.metadata.id,
          request: {
            model: JEV_MODEL,
            state: judgment.state,
            questions: { [judgment.metadata.id]: judgment.question },
          },
          response: {
            model: JEV_MODEL,
            answers: { [judgment.metadata.id]: { type: 'noul', noul: yes } },
            usage: { input_tokens: 1, output_tokens: 1 },
          },
          distribution: {
            kind: 'noul',
            probabilityYes: yes,
            probabilityNo: Number((1 - yes).toFixed(2)),
          },
          usage: { input_tokens: 1, output_tokens: 1 },
          servedModel: JEV_MODEL,
          cache: { key: `k-${calls.length}`, hit: false, stored: true },
          raw: {},
        }
      },
    }

    const grader = createV1NaturalnessGrader({ client })
    expect(grader.id).toBe(V1_JEV_GRADER_ID)
    expect(grader.kind).toBe('system-one-model')
    expect(grader.version).toBe(JEV_MODEL)
    expect(grader.rubricVersion).toBe(V1_JEV_RUBRIC_VERSION)
    expect(grader.model).toBe(JEV_MODEL)
    expect(V1_JEV_THRESHOLD).toBe(0.5)
    expect(V1_NATURALNESS_AXES).toStrictEqual([
      'opening.scenario_fit',
      'persona.consistency',
      'phase.resistance_progression',
      'closure.naturalness',
      'response.clarity',
    ])

    const metrics = await grader.score({
      manifest: {} as never,
      trials: [completedTrial()],
    })

    expect(calls).toHaveLength(5)
    expect(calls.every((call) => call.metadata.graderVersion === JEV_GRADER_VERSION)).toBe(true)

    // Minimal per-question state isolation checks
    const byAxis = new Map(calls.map((c) => [c.metadata.id.split('-').at(-1)!, c.state]))
    expect(Object.keys(byAxis.get('opening.scenario_fit')!)).toStrictEqual([
      'scenario',
      'persona',
      'openingMessage',
    ])
    expect(Object.keys(byAxis.get('persona.consistency')!)).toStrictEqual([
      'persona',
      'scenario',
      'conversation',
    ])
    expect(Object.keys(byAxis.get('phase.resistance_progression')!)).toStrictEqual([
      'scenario',
      'learnerProfile',
      'conversation',
    ])
    expect(Object.keys(byAxis.get('closure.naturalness')!)).toStrictEqual([
      'scenario',
      'endedBy',
      'conversation',
      'totalLearnerTurns',
    ])
    expect(
      (byAxis.get('closure.naturalness') as { readonly conversation?: unknown[] })?.conversation,
    ).toHaveLength(3)
    expect(Object.keys(byAxis.get('response.clarity')!)).toStrictEqual([
      'persona',
      'personaReplies',
    ])

    expect(metrics['opening.scenario_fit']).toBe(0.9)
    expect(metrics['closure.naturalness']).toBe(0.8)
    expect(metrics['opening.cross_scenario_leak_count']).toBe(0)
    expect(metrics['director.hot_path_blocking_count']).toBe(0)
    expect(metrics['greeting.bucket_a_isolation']).toBe(1)
    expect(metrics['session.completed_cleanly_rate']).toBe(1)
    expect(metrics['response.plain_text_rate']).toBe(1)
    expect(metrics).not.toHaveProperty('score')

    const details = await grader.details!({ manifest: {} as never, trials: [] })
    expect(details).toHaveLength(5)
    expect(calls).toHaveLength(5) // details() uses cached details without re-calling Jev
    expect(details[0]).toMatchObject({
      trialId: '0:en:en-deadline-coop',
      axis: 'opening.scenario_fit',
      metric: 'opening.scenario_fit',
      probability: 0.9,
      threshold: 0.5,
      distribution: { yes: 0.9, no: 0.1 },
      locale: 'en',
    })
  })

  it('throws on zero completed trials or failed Jev calls without turning errors into scores', async () => {
    const failClient: JevGrader = {
      async grade(judgment) {
        return {
          ok: false,
          questionId: judgment.metadata.id,
          cache: { key: 'k-fail', hit: false, stored: false },
          error: {
            name: 'JevUnavailableError',
            message: 'gateway 503',
            code: 'unavailable',
          } as never,
        }
      },
    }

    const grader = createV1NaturalnessGrader({ client: failClient })
    await expect(grader.score({ manifest: {} as never, trials: [] })).rejects.toThrow(
      'no completed session trial to grade; a semantic run has no evidence',
    )
    await expect(
      grader.score({ manifest: {} as never, trials: [completedTrial()] }),
    ).rejects.toThrow(/Jev call failed.*gateway 503.*never|not a "no"/)

    const choiceClient: JevGrader = {
      async grade(judgment) {
        return {
          ok: true,
          questionId: judgment.metadata.id,
          request: {
            model: JEV_MODEL,
            state: judgment.state,
            questions: { [judgment.metadata.id]: judgment.question },
          },
          response: {
            model: JEV_MODEL,
            answers: {
              [judgment.metadata.id]: { type: 'choice', choice: 'yes', probabilities: { yes: 1 } },
            },
            usage: { input_tokens: 1, output_tokens: 1 },
          },
          distribution: { kind: 'choice', choice: 'yes', probabilities: { yes: 1 } },
          usage: { input_tokens: 1, output_tokens: 1 },
          servedModel: JEV_MODEL,
          cache: { key: 'k', hit: true, stored: true },
          raw: {},
        }
      },
    }
    const nonNoulGrader = createV1NaturalnessGrader({ client: choiceClient })
    await expect(
      nonNoulGrader.score({ manifest: {} as never, trials: [completedTrial()] }),
    ).rejects.toThrow('Jev returned a non-boolean answer for a noul question')

    const frTrial: TrialRecord = {
      ...completedTrial(),
      lang: 'fr',
      task: { ...simulatedTask(), lang: 'fr', locale: 'fr' } as TaskEntry,
    }
    await expect(nonNoulGrader.score({ manifest: {} as never, trials: [frTrial] })).rejects.toThrow(
      'V1 naturalness grader supports English tasks only; received lang "fr"',
    )
  })
})

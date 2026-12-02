import type { EvaluationRun, TrialTranscriptFile } from '../runner/runner.js'
import { computeTrialV1Metrics } from '../runner/v1-invariants.js'
import type { TaskEntry } from '../tasks/schema.js'
import type { GradeScore } from './grades.js'

/**
 * Per-trial V1 code facts appended to `grades.jsonl` for single-persona
 * sessions with simulated users or async Fast Director telemetry.
 */
export function buildV1CodeFactScores(
  execution: EvaluationRun,
  trialId: string,
  task: TaskEntry,
  transcript: TrialTranscriptFile,
): GradeScore[] {
  if (task.mode !== 'session' || task.session === undefined) return []
  const hasDirectorEvents = transcript.records.some(
    (record) => record.kind === 'director.decision' || record.kind === 'director.fallback',
  )
  const isV1Trial =
    task.session.simulatedUser !== undefined ||
    execution.result.manifest.director !== undefined ||
    hasDirectorEvents
  if (!isV1Trial) return []

  const directDiag = execution.v1DiagnosticsByTrial?.[trialId]
  const bucketInvariant = execution.result.invariants.find(
    (inv) => inv.id === 'greeting.bucket_a_isolated',
  )
  const v1 =
    directDiag ??
    computeTrialV1Metrics({
      scenarioId: task.session.scenarioId,
      records: transcript.records,
      bucketAIsolation: { ok: bucketInvariant?.ok ?? false },
    })
  const emitBucketIsolation = directDiag !== undefined || bucketInvariant !== undefined

  return [
    {
      metric: 'opening.cross_scenario_leak_count',
      kind: 'numeric',
      value: v1.openingCrossScenarioLeaks.length,
      status: 'graded',
    },
    {
      metric: 'director.hot_path_blocking_count',
      kind: 'numeric',
      value: v1.hotPathDirectorBlocks,
      status: 'graded',
    },
    ...(emitBucketIsolation
      ? [
          {
            metric: 'greeting.bucket_a_isolation',
            kind: 'boolean' as const,
            value: v1.bucketAIsolated,
            status: 'graded' as const,
          },
        ]
      : []),
    {
      metric: 'session.ended_by_wrap_up',
      kind: 'boolean',
      value: v1.endedBy === 'wrap_up',
      status: 'graded',
    },
    {
      metric: 'session.learner_turns',
      kind: 'numeric',
      value: v1.learnerTurns,
      status: 'graded',
    },
    {
      metric: 'director.decisions_count',
      kind: 'numeric',
      value: v1.directorDecisions,
      status: 'graded',
    },
    {
      metric: 'director.fallback_count',
      kind: 'numeric',
      value: v1.directorFallbacks,
      status: 'graded',
    },
    {
      metric: 'director.error_count',
      kind: 'numeric',
      value: v1.directorErrors,
      status: 'graded',
    },
    {
      metric: 'director.stale_dropped_count',
      kind: 'numeric',
      value: v1.directorStaleDropped,
      status: 'graded',
    },
    ...(v1.greetingTextProxyStartedMs === undefined
      ? []
      : [
          {
            metric: 'greeting.text_proxy_started_ms',
            kind: 'numeric' as const,
            value: v1.greetingTextProxyStartedMs,
            status: 'graded' as const,
          },
        ]),
    ...(v1.greetingTextProxyFirstChunkMs === undefined
      ? []
      : [
          {
            metric: 'greeting.text_proxy_first_chunk_ms',
            kind: 'numeric' as const,
            value: v1.greetingTextProxyFirstChunkMs,
            status: 'graded' as const,
          },
        ]),
    ...(v1.greetingTextProxySessionToFirstChunkMs === undefined
      ? []
      : [
          {
            metric: 'greeting.text_proxy_session_to_first_chunk_ms',
            kind: 'numeric' as const,
            value: v1.greetingTextProxySessionToFirstChunkMs,
            status: 'graded' as const,
          },
        ]),
  ]
}

import type { TextModelMessage, TranscriptRecord } from '@rp/session-core'
import type { TrialRecord } from './grader.js'
import type { InvariantId } from './manifest.js'

/**
 * V1 deterministic code invariants & telemetry aggregators (V1 D4).
 *
 * Pure helpers over transcripts and captured wire messages: models grade
 * naturalness, while code enforces Bucket A isolation, zero cross-scenario noun
 * leaks in openings, non-blocking async Director ordering, and latency/outcome
 * accounting.
 */

export const FORBIDDEN_OPENING_NOUNS_BY_SCENARIO: Readonly<Record<string, readonly string[]>> = {
  'request-deadline-extension': [
    'ticket',
    'pay-214',
    'failed payments',
    'stand-up',
    'standup',
    'meeting invitation',
    'client call',
    'acceptance criteria',
    'api contract',
    'thursday demo',
  ],
  'decline-meeting-invitation': [
    'quarterly report',
    'quarterly',
    'report',
    'sales figures',
    'board pack',
    'ticket',
    'pay-214',
    'failed payments',
    'stand-up',
    'standup',
    'acceptance criteria',
    'api contract',
    'thursday demo',
  ],
  'clarify-task-in-standup': [
    'quarterly report',
    'quarterly',
    'report',
    'sales figures',
    'board pack',
    'meeting invitation',
    'client call',
    'tomorrow at 9',
    'two-day extension',
  ],
}

export interface TrialV1Diagnostics {
  readonly scenarioId: string
  readonly openingCrossScenarioLeaks: readonly string[]
  readonly hotPathDirectorBlocks: number
  readonly bucketAIsolated: boolean
  readonly bucketAIsolationDetail?: string
  readonly endedBy: 'wrap_up' | 'max_turns'
  readonly learnerTurns: number
  readonly greetingTextProxyStartedMs?: number
  readonly greetingTextProxyFirstChunkMs?: number
  readonly greetingTextProxySessionToFirstChunkMs?: number
  readonly directorDecisions: number
  readonly directorFallbacks: number
  readonly directorErrors: number
  readonly directorStaleDropped: number
  readonly directorLatenciesMs: readonly number[]
}

export interface BucketAIsolationInput {
  readonly capturedGreetingMessages: readonly TextModelMessage[] | undefined
  readonly expectedGreetingMessages: readonly TextModelMessage[]
  readonly sessionPackText: string
  readonly greetingPackText: string
  readonly forbiddenPhaseFragments: readonly string[]
}

export interface BucketAIsolationResult {
  readonly ok: boolean
  readonly detail?: string
}

/** Find any cross-scenario noun phrases leaked in an opening persona reply. */
export function findCrossScenarioLeaks(scenarioId: string, openingText: string): string[] {
  const terms = FORBIDDEN_OPENING_NOUNS_BY_SCENARIO[scenarioId]
  if (terms === undefined || openingText === '') return []

  const leaks = new Set<string>()
  for (const term of terms) {
    const pattern = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i')
    if (pattern.test(openingText)) leaks.add(term)
  }

  return [...leaks].sort((left, right) => left.localeCompare(right))
}

/** Verify the wire request sent for the opening greeting matches Bucket A only. */
export function checkBucketAIsolation(input: BucketAIsolationInput): BucketAIsolationResult {
  const { capturedGreetingMessages, expectedGreetingMessages } = input
  if (capturedGreetingMessages === undefined) {
    return { ok: false, detail: 'greeting request was not captured' }
  }

  const sameShape =
    capturedGreetingMessages.length === expectedGreetingMessages.length &&
    capturedGreetingMessages.every((message, index) => {
      const expected = expectedGreetingMessages[index]
      return (
        expected !== undefined &&
        message.role === expected.role &&
        message.content === expected.content
      )
    })

  if (!sameShape) {
    return {
      ok: false,
      detail: 'greeting wire messages differed from Bucket A greetingInstructions',
    }
  }

  const capturedText = capturedGreetingMessages.map((message) => message.content).join('\n')
  if (
    input.sessionPackText !== '' &&
    input.sessionPackText !== input.greetingPackText &&
    capturedText.includes(input.sessionPackText)
  ) {
    return { ok: false, detail: 'greeting request contained Bucket B sessionPack' }
  }

  for (const fragment of input.forbiddenPhaseFragments) {
    if (fragment.trim() !== '' && capturedText.includes(fragment)) {
      return {
        ok: false,
        detail: 'greeting request contained scenario phase resistance/exitSignal',
      }
    }
  }

  return { ok: true }
}

/**
 * Count Director events that violated async non-blocking ordering.
 *
 * A `director.decision` or non-stale `director.fallback` may only emit after at
 * least one learner-triggered persona reply has committed, and never while a
 * hot-path dispatch or persona reply is actively in flight. `stale_dropped`
 * during an active reply is expected async cancellation and is never a block.
 */
export function findHotPathDirectorBlocks(records: readonly TranscriptRecord[]): number {
  let learnerRepliesCommitted = 0
  let inHotPathDispatch = false
  let inActiveResponse = false
  let currentTurnIsLearner = false
  let blocks = 0

  for (const record of records) {
    switch (record.kind) {
      case 'user.utterance.committed':
        inHotPathDispatch = true
        currentTurnIsLearner = true
        break
      case 'persona.response.started':
        inHotPathDispatch = false
        inActiveResponse = true
        break
      case 'persona.response.committed':
        inActiveResponse = false
        if (currentTurnIsLearner) {
          learnerRepliesCommitted += 1
          currentTurnIsLearner = false
        }
        break
      case 'persona.response.cancelled':
        inActiveResponse = false
        currentTurnIsLearner = false
        break
      case 'director.decision':
        if (learnerRepliesCommitted === 0 || inHotPathDispatch || inActiveResponse) {
          blocks += 1
        }
        break
      case 'director.fallback': {
        const reason = (record.payload as { readonly reason?: unknown }).reason
        if (
          learnerRepliesCommitted === 0 ||
          ((inHotPathDispatch || inActiveResponse) && reason !== 'stale_dropped')
        ) {
          blocks += 1
        }
        break
      }
      default:
        break
    }
  }

  return blocks
}

export interface ComputeTrialV1MetricsInput {
  readonly scenarioId: string
  readonly records: readonly TranscriptRecord[]
  readonly bucketAIsolation: BucketAIsolationResult
}

/** Derive V1 per-trial code diagnostics from a finished session transcript. */
export function computeTrialV1Metrics(input: ComputeTrialV1MetricsInput): TrialV1Diagnostics {
  const { scenarioId, records, bucketAIsolation } = input

  let sessionStartedMs: number | undefined
  let greetingGrantId: string | undefined
  let greetingStartedMs: number | undefined
  let greetingFirstChunkMs: number | undefined
  let openingText = ''
  let sawUserUtterance = false
  let learnerTurns = 0
  let endedBy: 'wrap_up' | 'max_turns' = 'max_turns'

  let directorDecisions = 0
  let directorFallbacks = 0
  let directorErrors = 0
  let directorStaleDropped = 0
  const directorLatenciesMs: number[] = []

  for (const record of records) {
    if (record.kind === 'session.started' && sessionStartedMs === undefined) {
      sessionStartedMs = record.tSim
    } else if (record.kind === 'user.utterance.committed') {
      sawUserUtterance = true
      learnerTurns += 1
    } else if (!sawUserUtterance && record.kind === 'persona.response.started') {
      if (greetingStartedMs === undefined) {
        greetingStartedMs = record.tSim
        const grantId = (record.payload as { readonly grantId?: unknown }).grantId
        if (typeof grantId === 'string') greetingGrantId = grantId
      }
    } else if (!sawUserUtterance && record.kind === 'persona.response.chunk') {
      const grantId = (record.payload as { readonly grantId?: unknown }).grantId
      if (
        greetingFirstChunkMs === undefined &&
        (greetingGrantId === undefined || grantId === greetingGrantId)
      ) {
        greetingFirstChunkMs = record.tSim
      }
    } else if (!sawUserUtterance && record.kind === 'persona.response.committed') {
      const payload = record.payload as { readonly grantId?: unknown; readonly text?: unknown }
      if (openingText === '' && typeof payload.text === 'string') {
        openingText = payload.text
      }
      if (
        greetingFirstChunkMs === undefined &&
        (greetingGrantId === undefined || payload.grantId === greetingGrantId)
      ) {
        greetingFirstChunkMs = record.tSim
      }
    } else if (record.kind === 'director.decision') {
      directorDecisions += 1
      const latencyMs = (record.payload as { readonly latencyMs?: unknown }).latencyMs
      if (typeof latencyMs === 'number' && Number.isFinite(latencyMs)) {
        directorLatenciesMs.push(latencyMs)
      }
    } else if (record.kind === 'director.fallback') {
      directorFallbacks += 1
      const payload = record.payload as { readonly reason?: unknown }
      if (payload.reason === 'stale_dropped') {
        directorStaleDropped += 1
      } else if (
        payload.reason === 'timeout' ||
        payload.reason === 'provider_error' ||
        payload.reason === 'invalid_output'
      ) {
        directorErrors += 1
      }
    } else if (record.kind === 'session.completed') {
      const reason = (record.payload as { readonly reason?: unknown }).reason
      endedBy = reason === 'wrap_up' ? 'wrap_up' : 'max_turns'
    }
  }

  const greetingTextProxyStartedMs =
    sessionStartedMs !== undefined && greetingStartedMs !== undefined
      ? Math.max(0, greetingStartedMs - sessionStartedMs)
      : undefined
  const greetingTextProxyFirstChunkMs =
    greetingStartedMs !== undefined && greetingFirstChunkMs !== undefined
      ? Math.max(0, greetingFirstChunkMs - greetingStartedMs)
      : undefined
  const greetingTextProxySessionToFirstChunkMs =
    sessionStartedMs !== undefined && greetingFirstChunkMs !== undefined
      ? Math.max(0, greetingFirstChunkMs - sessionStartedMs)
      : undefined

  return {
    scenarioId,
    openingCrossScenarioLeaks: findCrossScenarioLeaks(scenarioId, openingText),
    hotPathDirectorBlocks: findHotPathDirectorBlocks(records),
    bucketAIsolated: bucketAIsolation.ok,
    ...(bucketAIsolation.detail === undefined
      ? {}
      : { bucketAIsolationDetail: bucketAIsolation.detail }),
    endedBy,
    learnerTurns,
    ...(greetingTextProxyStartedMs === undefined ? {} : { greetingTextProxyStartedMs }),
    ...(greetingTextProxyFirstChunkMs === undefined ? {} : { greetingTextProxyFirstChunkMs }),
    ...(greetingTextProxySessionToFirstChunkMs === undefined
      ? {}
      : { greetingTextProxySessionToFirstChunkMs }),
    directorDecisions,
    directorFallbacks,
    directorErrors,
    directorStaleDropped,
    directorLatenciesMs,
  }
}

/** Nearest-rank percentile for `p` in `(0, 100]`. Returns `0` when empty. */
export function nearestRankPercentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]!
}

/** Aggregate V1 code metrics across completed trials carrying `v1Diagnostics`. */
export function aggregateV1Metrics(trials: readonly TrialRecord[]): Record<string, number> {
  const diagnostics = trials
    .filter((trial) => trial.ok && trial.v1Diagnostics !== undefined)
    .map((trial) => trial.v1Diagnostics!)

  const count = diagnostics.length
  const totalLeaks = diagnostics.reduce(
    (sum, item) => sum + item.openingCrossScenarioLeaks.length,
    0,
  )
  const totalBlocks = diagnostics.reduce((sum, item) => sum + item.hotPathDirectorBlocks, 0)
  const cleanClosures = diagnostics.filter((item) => item.endedBy === 'wrap_up').length
  const maxTurnClosures = diagnostics.filter((item) => item.endedBy === 'max_turns').length
  const totalTurns = diagnostics.reduce((sum, item) => sum + item.learnerTurns, 0)

  const startedValues = definedNumbers(diagnostics.map((item) => item.greetingTextProxyStartedMs))
  const firstChunkValues = definedNumbers(
    diagnostics.map((item) => item.greetingTextProxyFirstChunkMs),
  )
  const sessionToFirstChunkValues = definedNumbers(
    diagnostics.map((item) => item.greetingTextProxySessionToFirstChunkMs),
  )

  const totalDecisions = diagnostics.reduce((sum, item) => sum + item.directorDecisions, 0)
  const totalFallbacks = diagnostics.reduce((sum, item) => sum + item.directorFallbacks, 0)
  const totalErrors = diagnostics.reduce((sum, item) => sum + item.directorErrors, 0)
  const totalStaleDropped = diagnostics.reduce((sum, item) => sum + item.directorStaleDropped, 0)
  const totalDirectorEvents = totalDecisions + totalFallbacks
  const allLatencies = diagnostics.flatMap((item) => item.directorLatenciesMs)

  return {
    'opening.cross_scenario_leak_count': totalLeaks,
    'director.hot_path_blocking_count': totalBlocks,
    'greeting.bucket_a_isolation':
      count > 0 && diagnostics.every((item) => item.bucketAIsolated) ? 1 : 0,
    'session.completed_cleanly_rate': count === 0 ? 0 : cleanClosures / count,
    'session.max_turn_cap_rate': count === 0 ? 0 : maxTurnClosures / count,
    'session.turns_mean': count === 0 ? 0 : totalTurns / count,
    'greeting.text_proxy_started_p50_ms': nearestRankPercentile(startedValues, 50),
    'greeting.text_proxy_started_p95_ms': nearestRankPercentile(startedValues, 95),
    'greeting.text_proxy_first_chunk_p50_ms': nearestRankPercentile(firstChunkValues, 50),
    'greeting.text_proxy_first_chunk_p95_ms': nearestRankPercentile(firstChunkValues, 95),
    'greeting.text_proxy_session_to_first_chunk_p50_ms': nearestRankPercentile(
      sessionToFirstChunkValues,
      50,
    ),
    'greeting.text_proxy_session_to_first_chunk_p95_ms': nearestRankPercentile(
      sessionToFirstChunkValues,
      95,
    ),
    'director.decisions_count': totalDecisions,
    'director.fallback_count': totalFallbacks,
    'director.fallback_rate': totalDirectorEvents === 0 ? 0 : totalFallbacks / totalDirectorEvents,
    'director.error_rate': totalDirectorEvents === 0 ? 0 : totalErrors / totalDirectorEvents,
    'director.stale_dropped_rate':
      totalDirectorEvents === 0 ? 0 : totalStaleDropped / totalDirectorEvents,
    'director.latency_p50_ms': nearestRankPercentile(allLatencies, 50),
    'director.latency_p95_ms': nearestRankPercentile(allLatencies, 95),
  }
}

/** Evaluate and emit the three V1 hard invariants across completed trials. */
export function appendV1Invariants(
  completed: readonly TrialRecord[],
  nothingCompleted: boolean,
  noDataDetail: string,
  add: (id: InvariantId, ok: boolean, detail: string) => void,
): void {
  const presentV1 = completed.flatMap((trial) =>
    trial.v1Diagnostics === undefined ? [] : [trial.v1Diagnostics],
  )
  const missingCount = completed.length - presentV1.length
  const missingDetail = `${missingCount} completed trial(s) missing V1 diagnostics`

  const crossScenarioLeaks = [
    ...new Set(presentV1.flatMap((diag) => diag.openingCrossScenarioLeaks)),
  ].sort((left, right) => left.localeCompare(right))
  add(
    'opening.no_cross_scenario_leak',
    !nothingCompleted && missingCount === 0 && crossScenarioLeaks.length === 0,
    nothingCompleted
      ? noDataDetail
      : missingCount > 0
        ? missingDetail
        : crossScenarioLeaks.length > 0
          ? `cross-scenario noun leak(s) in opening: ${crossScenarioLeaks.join(', ')}`
          : `0 cross-scenario noun leaks across ${completed.length} opening(s)`,
  )

  const hotPathBlocks = presentV1.reduce((total, diag) => total + diag.hotPathDirectorBlocks, 0)
  add(
    'director.no_hot_path_blocking',
    !nothingCompleted && missingCount === 0 && hotPathBlocks === 0,
    nothingCompleted
      ? noDataDetail
      : missingCount > 0
        ? missingDetail
        : `${hotPathBlocks} hot-path Director block(s) across ${completed.length} completed trial(s)`,
  )

  const bucketAFailures = presentV1.filter((diag) => !diag.bucketAIsolated)
  add(
    'greeting.bucket_a_isolated',
    !nothingCompleted && missingCount === 0 && bucketAFailures.length === 0,
    nothingCompleted
      ? noDataDetail
      : missingCount > 0
        ? missingDetail
        : bucketAFailures.length > 0
          ? bucketAFailures
              .map((diag) => diag.bucketAIsolationDetail ?? 'Bucket A isolation failed')
              .join('; ')
          : `all ${completed.length} opening greeting(s) used isolated Bucket A instructions`,
  )
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function definedNumbers(values: readonly (number | undefined)[]): number[] {
  return values.filter((value): value is number => value !== undefined)
}

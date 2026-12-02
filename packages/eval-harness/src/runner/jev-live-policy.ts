import type { RoutingContext, RoutingDecline } from '@rp/routing-policy'
import type {
  PersonaPolicyDecision,
  PersonaPolicyInput,
  PersonaTurnPolicy,
  TurnRequest,
} from '@rp/session-core'
import type { JevRoutingJudge } from '../jev/routing.js'
import { JEV_CENTRAL_POLICY_VERSION, runJevRoutingReplay } from './routing.js'

export const JEV_CENTRAL_LIVE_POLICY_ID = 'jev-central'
export const JEV_CENTRAL_LIVE_POLICY_VERSION = JEV_CENTRAL_POLICY_VERSION
export const JEV_LIVE_REQUEST_WINDOW_MS = 2_000
export const JEV_LIVE_DEADLINE_MARGIN_MS = 300
export function jevLiveDeadlineMs(requestWindowMs: number): number {
  return Math.max(1, requestWindowMs - JEV_LIVE_DEADLINE_MARGIN_MS)
}
export const JEV_LIVE_DEFAULT_DEADLINE_MS = jevLiveDeadlineMs(JEV_LIVE_REQUEST_WINDOW_MS)

export type JevLiveFailureCause = 'timeout' | 'error'

export interface JevLiveFailure {
  readonly turnId: string
  readonly cause: JevLiveFailureCause
}

export interface JevCentralLivePolicyOptions {
  readonly judge: JevRoutingJudge
  readonly fallback: PersonaTurnPolicy<RoutingContext>
  readonly deadlineMs?: number
  readonly onFailure?: (failure: JevLiveFailure) => void
}

type CentralOutcome =
  | {
      readonly kind: 'speak'
      readonly personaId: string
      readonly request: TurnRequest
      readonly declines: readonly RoutingDecline[]
    }
  | { readonly kind: 'yield'; readonly declines: readonly RoutingDecline[] }

function decline(reason: RoutingDecline['reason'] | undefined): PersonaPolicyDecision {
  return reason === undefined ? { kind: 'decline' } : { kind: 'decline', reason }
}

interface TurnCache {
  readonly turnId: string
  readonly outcome: Promise<CentralOutcome>
}

export function createJevCentralLivePolicy(
  options: JevCentralLivePolicyOptions,
): PersonaTurnPolicy<RoutingContext> {
  const deadlineMs = options.deadlineMs ?? JEV_LIVE_DEFAULT_DEADLINE_MS
  let cache: TurnCache | undefined

  async function decideFromModel(
    input: PersonaPolicyInput<RoutingContext>,
  ): Promise<CentralOutcome> {
    const result = await runJevRoutingReplay(input.context, 'central_selection', options.judge, {
      seed: 0,
      deadlineMs,
    })
    if (!result.ok) {
      options.onFailure?.({ turnId: input.turnId, cause: result.cause })
      throw new Error(`jev-central failed on ${input.turnId}: ${result.error}`)
    }
    const { outcome, declines } = result.decision
    return outcome.kind === 'speak'
      ? { kind: 'speak', personaId: outcome.personaId, request: outcome.request, declines }
      : { kind: 'yield', declines }
  }

  function outcomeFor(input: PersonaPolicyInput<RoutingContext>): Promise<CentralOutcome> {
    if (cache?.turnId !== input.turnId) {
      cache = { turnId: input.turnId, outcome: decideFromModel(input) }
    }
    return cache.outcome
  }

  return {
    async decide(input) {
      if (input.action !== 'speak') return options.fallback.decide(input)
      const outcome = await outcomeFor(input)
      const reason = outcome.declines.find((entry) => entry.personaId === input.personaId)?.reason
      if (outcome.kind === 'yield') return decline(reason)
      if (outcome.personaId !== input.personaId) return decline(reason)
      return { kind: 'request', request: outcome.request }
    },
  }
}

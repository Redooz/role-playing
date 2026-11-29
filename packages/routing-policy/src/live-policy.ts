import type {
  PersonaPolicyDecision,
  PersonaPolicyInput,
  PersonaTurnPolicy,
  TurnRequest,
} from '@rp/session-core'
import type { RoutingContext } from './schemas.js'
import { derivePersonaDecision, deriveTurnRequest, type PersonaDecision } from './derive.js'
import {
  deterministicJudgments,
  isPersonaAddressed,
  lastUserUtterance,
  personaFor,
} from './features.js'

/**
 * `det-persona` — the M3b live control arm.
 *
 * It is the existing M3a per-persona deterministic policy adapted to the live
 * policy port. It is a control arm, not an adopted routing policy: no model is
 * called, nothing is ranked twice, and the policy owns no grant lifecycle.
 *
 * Interjection is deliberately conservative. A persona asks to interject only
 * when the committed learner utterance directly addresses it while another
 * persona holds the grant. Any wider rule would need the active partial text or
 * a model judgment; neither belongs to this deterministic arm.
 */
export const DET_PERSONA_LIVE_POLICY_ID = 'det-persona'
export const DET_PERSONA_LIVE_POLICY_VERSION = 'm3b-det-persona-live-policy-v1'

/**
 * Map a decision to the portable policy shape.
 *
 * Deterministic judgments cannot produce `unsettled`; if that ever changes, the
 * turn is a failed policy call, not a "no". The request is built lazily so the
 * error path does not fabricate a speaker.
 */
export function policyDecisionFor(
  decision: PersonaDecision,
  requestFor: () => TurnRequest,
): PersonaPolicyDecision {
  if (decision.kind === 'unsettled') {
    throw new Error('det-persona cannot produce an unsettled decision')
  }
  if (decision.kind === 'decline') return { kind: 'decline', reason: decision.reason }
  return { kind: 'request', request: requestFor() }
}

/** Create one deterministic policy instance for a session or a trial. */
export function createDetPersonaLivePolicy(): PersonaTurnPolicy<RoutingContext> {
  return {
    decide(input: PersonaPolicyInput<RoutingContext>) {
      const context = input.context
      if (input.turnId !== context.turnId) {
        throw new Error(
          `det-persona received turn "${input.turnId}" for context turn "${context.turnId}"`,
        )
      }

      const persona = personaFor(context, input.personaId)
      const utterance = lastUserUtterance(context)
      const judgments = deterministicJudgments(context, persona, utterance)
      const decision = derivePersonaDecision(judgments)

      if (input.action === 'speak') {
        // Deterministic judgments are 0/1, so `derivePersonaDecision` can only
        // return request or decline here; `policyDecisionFor` rejects anything
        // else instead of turning an uncertain call into a decline.
        return policyDecisionFor(decision, () =>
          deriveTurnRequest(context, persona, judgments, utterance),
        )
      }

      if (input.targetGrantId === undefined) {
        throw new Error('det-persona needs a target grant id to evaluate an interjection')
      }
      if (!isPersonaAddressed(context, persona, utterance)) {
        return { kind: 'decline', reason: 'no_contribution' }
      }

      const request = deriveTurnRequest(context, persona, judgments, utterance)
      return {
        kind: 'request',
        request: {
          ...request,
          action: 'interject',
          targetGrantId: input.targetGrantId,
        },
      }
    },
  }
}

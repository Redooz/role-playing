import type { TurnArbiterConfig } from './config.js'
import { emit, idleAfter, revoke, revokeEffects, unchanged } from './effects.js'
import { onPartial } from './grant.js'
import { onInterject, resolveInterjects } from './interject.js'
import { parseArbiterInput } from './input.js'
import { onResponseEnded } from './recovery.js'
import type { ArbiterCounters, ArbiterInput, ArbiterResult, ArbiterState } from './types.js'
import { decide, onDeclined, onPolicyFailed, onRequest, onUserCommitted } from './window.js'

export const INITIAL_COUNTERS: ArbiterCounters = Object.freeze({
  grantsIssued: 0,
  agentOnlyTurns: 0,
  consecutiveFailures: 0,
  interjections: [],
})

export const INITIAL_ARBITER_STATE: ArbiterState = Object.freeze({
  phase: 'idle',
  counters: INITIAL_COUNTERS,
})

function onTick(
  state: ArbiterState,
  input: Extract<ArbiterInput, { kind: 'tick' }>,
  config: TurnArbiterConfig,
): ArbiterResult {
  if (state.phase === 'grant_active') {
    if (input.nowMs >= state.grant.expiresAtMs) {
      return revoke(state, 'timeout', true)
    }
    if (!state.grant.interjectWindowClosed && input.nowMs >= state.grant.interjectWindowEndsAtMs) {
      return resolveInterjects(state, input.nowMs, config)
    }
    return unchanged(state)
  }

  if (state.phase === 'window_open' && input.nowMs >= state.turn.windowEndsAtMs) {
    return decide(state, input.nowMs, config, {
      reason: 'policy_timeout',
      cause: state.turn.failureCause,
    })
  }

  return unchanged(state)
}

function onUserBargeIn(state: ArbiterState): ArbiterResult {
  if (state.phase === 'grant_active') {
    return {
      state: idleAfter(state.counters),
      effects: [
        emit('user.barge_in', { targetGrantId: state.grant.grantId }),
        ...revokeEffects(state.grant.grantId, 'user_barge_in'),
      ],
    }
  }
  if (state.phase === 'window_open') {
    return { state: idleAfter(state.counters), effects: [emit('user.barge_in', {})] }
  }
  return unchanged(state)
}

function onClose(state: ArbiterState): ArbiterResult {
  if (state.phase === 'ended') return unchanged(state)

  const revoked =
    state.phase === 'grant_active' ? revokeEffects(state.grant.grantId, 'session_completed') : []
  return {
    state: { phase: 'ended', counters: state.counters },
    effects: [...revoked, emit('session.completed', {}), { kind: 'close_session' }],
  }
}

export function reduce(
  state: ArbiterState,
  input: ArbiterInput,
  config: TurnArbiterConfig,
): ArbiterResult {
  const valid = parseArbiterInput(input, config)
  if (valid === undefined) return unchanged(state)

  switch (valid.kind) {
    case 'user_committed':
      return onUserCommitted(state, valid, config)
    case 'request':
      return valid.request.action === 'interject'
        ? onInterject(state, valid, config)
        : onRequest(state, valid, config)
    case 'declined':
      return onDeclined(state, valid, config)
    case 'policy_failed':
      return onPolicyFailed(state, valid, config)
    case 'partial':
      return onPartial(state, valid)
    case 'user_barge_in':
      return onUserBargeIn(state)
    case 'tick':
      return onTick(state, valid, config)
    case 'response_ended':
      return onResponseEnded(state, valid, config)
    case 'close':
      return onClose(state)
  }
}

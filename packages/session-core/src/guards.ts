import type { SessionEvent, TurnGrant } from './events.js'

export type GuardCode =
  | 'grant_conflict'
  | 'grant_reissued'
  | 'response_missing_grant_id'
  | 'response_unknown_grant'
  | 'response_stale_grant'
  | 'revocation_unknown_grant'
  | 'stale_sequence'
  | 'seq_not_monotonic'

export interface Violation {
  readonly code: GuardCode
  readonly message: string
}

export interface GuardResult {
  readonly ok: boolean
  readonly violations: readonly Violation[]
}

export interface GuardOptions {
  readonly strict?: boolean
}

export interface GrantLedger {
  readonly currentGrant: TurnGrant | undefined
  readonly grantedGrantIds: readonly string[]
  readonly revokedGrantIds: readonly string[]
  readonly lastSequenceByStream: Readonly<Record<string, number>>
}

export interface TurnGuardReport extends GuardResult {
  readonly ledger: GrantLedger
}

export function createGrantLedger(): GrantLedger {
  return {
    currentGrant: undefined,
    grantedGrantIds: [],
    revokedGrantIds: [],
    lastSequenceByStream: {},
  }
}

export class GuardViolationError extends Error {
  readonly violations: readonly Violation[]

  constructor(violations: readonly Violation[]) {
    super(`session guard violated: ${violations.map((v) => `${v.code} (${v.message})`).join('; ')}`)
    this.name = 'GuardViolationError'
    this.violations = violations
  }
}

export function enforceGuardResult<T extends GuardResult>(
  result: T,
  options: GuardOptions = {},
): T {
  if (options.strict === true && !result.ok) {
    throw new GuardViolationError(result.violations)
  }
  return result
}

export function observeTurnEvent(
  ledger: GrantLedger,
  event: SessionEvent,
): { readonly ledger: GrantLedger; readonly violations: readonly Violation[] } {
  const violations: Violation[] = []
  let currentGrant = ledger.currentGrant
  let grantedGrantIds = ledger.grantedGrantIds
  let revokedGrantIds = ledger.revokedGrantIds
  let lastSequenceByStream = ledger.lastSequenceByStream

  switch (event.type) {
    case 'turn.granted': {
      const { grant } = event.payload

      if (grantedGrantIds.includes(grant.grantId)) {
        violations.push({
          code: 'grant_reissued',
          message: `grant ${grant.grantId} was already issued; grant ids must not be reused`,
        })
        break
      }

      if (currentGrant !== undefined && !revokedGrantIds.includes(currentGrant.grantId)) {
        violations.push({
          code: 'grant_conflict',
          message: `grant ${grant.grantId} issued while grant ${currentGrant.grantId} is still current`,
        })
        break
      }

      grantedGrantIds = [...grantedGrantIds, grant.grantId]
      currentGrant = grant
      break
    }

    case 'turn.revoked': {
      const { grantId } = event.payload

      if (!grantedGrantIds.includes(grantId)) {
        violations.push({
          code: 'revocation_unknown_grant',
          message: `turn.revoked names grant ${grantId}, which was never granted`,
        })
        break
      }

      if (revokedGrantIds.includes(grantId)) break

      revokedGrantIds = [...revokedGrantIds, grantId]
      if (currentGrant?.grantId === grantId) currentGrant = undefined
      break
    }

    case 'persona.response.started':
    case 'persona.response.chunk':
    case 'persona.utterance.partial':
    case 'persona.response.committed':
    case 'persona.response.cancelled': {
      const payload: { grantId?: unknown; sequence?: unknown } = event.payload
      const grantId =
        typeof payload.grantId === 'string' && payload.grantId.length > 0
          ? payload.grantId
          : undefined

      if (grantId === undefined) {
        violations.push({
          code: 'response_missing_grant_id',
          message: `${event.type} requires a grantId`,
        })
        break
      }

      if (!grantedGrantIds.includes(grantId)) {
        violations.push({
          code: 'response_unknown_grant',
          message: `${event.type} names grant ${grantId}, which was never granted`,
        })
        break
      }

      if (revokedGrantIds.includes(grantId)) {
        if (event.type !== 'persona.response.cancelled') {
          violations.push({
            code: 'response_stale_grant',
            message: `${event.type} names revoked grant ${grantId}; late output is discarded`,
          })
        }
        break
      }

      if (currentGrant?.grantId !== grantId) {
        violations.push({
          code: 'response_stale_grant',
          message: `${event.type} names grant ${grantId}, which is not the current grant`,
        })
        break
      }

      if (event.type === 'persona.response.chunk' || event.type === 'persona.utterance.partial') {
        const sequence = payload.sequence
        if (typeof sequence === 'number') {
          const streamKey = `${grantId}:${event.type}`
          const last = lastSequenceByStream[streamKey]

          if (last !== undefined && sequence <= last) {
            violations.push({
              code: 'stale_sequence',
              message: `${event.type} sequence ${sequence} for grant ${grantId} is not greater than ${last}`,
            })
          }

          const next = last === undefined ? sequence : Math.max(last, sequence)
          lastSequenceByStream = { ...lastSequenceByStream, [streamKey]: next }
        }
      }

      if (
        event.type === 'persona.response.committed' ||
        event.type === 'persona.response.cancelled'
      ) {
        currentGrant = undefined
      }
      break
    }

    case 'turn.user_yielded':
    case 'session.completed': {
      currentGrant = undefined
      break
    }

    default:
      break
  }

  return {
    ledger: { currentGrant, grantedGrantIds, revokedGrantIds, lastSequenceByStream },
    violations,
  }
}

export function guardTurnEvents(
  events: readonly SessionEvent[],
  options: GuardOptions = {},
): TurnGuardReport {
  let ledger = createGrantLedger()
  const violations: Violation[] = []

  for (const event of events) {
    const outcome = observeTurnEvent(ledger, event)
    ledger = outcome.ledger
    violations.push(...outcome.violations)
  }

  return enforceGuardResult({ ok: violations.length === 0, violations, ledger }, options)
}

export function checkTranscriptSequence(records: readonly { readonly seq: number }[]): GuardResult {
  const violations: Violation[] = []

  for (let index = 1; index < records.length; index += 1) {
    const previous = records[index - 1]
    const current = records[index]
    if (previous === undefined || current === undefined) continue

    if (current.seq <= previous.seq) {
      violations.push({
        code: 'seq_not_monotonic',
        message: `transcript seq must strictly increase: record ${index} has seq ${current.seq} after seq ${previous.seq}`,
      })
    }
  }

  return { ok: violations.length === 0, violations }
}

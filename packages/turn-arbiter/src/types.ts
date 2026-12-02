import type { RoutingContext } from '@rp/routing-policy'
import type {
  EventPayloadFor,
  PersonaDeclineReason,
  PersonaId,
  PolicyFailureCause,
  RevocationReason,
  SessionEventName,
  TurnRequest,
} from '@rp/session-core'

export type TurnArbiterPhase = 'idle' | 'window_open' | 'grant_active' | 'ended'

export interface ActiveTurn {
  readonly turnId: string
  readonly context: RoutingContext
  readonly eligiblePersonaIds: readonly PersonaId[]
  readonly seed: number
  readonly windowEndsAtMs: number
  readonly requests: readonly TurnRequest[]
  readonly declinedBy: readonly PersonaId[]
  readonly failedBy: readonly PersonaId[]
  readonly failureCause: PolicyFailureCause
}

export interface ActiveGrant {
  readonly grantId: string
  readonly personaId: PersonaId
  readonly expiresAtMs: number
  readonly interjectableFromMs: number
  readonly interjectWindowEndsAtMs: number
  readonly lastPartialSequence: number
  readonly interjects: readonly TurnRequest[]
  readonly interjectWindowClosed: boolean
  readonly replacementAttempts: number
}

export interface InterjectionRecord {
  readonly personaId: PersonaId
  readonly atMs: number
}

export interface ArbiterCounters {
  readonly grantsIssued: number
  readonly agentOnlyTurns: number
  readonly consecutiveFailures: number
  readonly interjections: readonly InterjectionRecord[]
}

export interface ArbiterIdleState {
  readonly phase: 'idle'
  readonly counters: ArbiterCounters
}

export interface ArbiterWindowState {
  readonly phase: 'window_open'
  readonly turn: ActiveTurn
  readonly counters: ArbiterCounters
}

export interface ArbiterGrantState {
  readonly phase: 'grant_active'
  readonly grant: ActiveGrant
  readonly turn: ActiveTurn
  readonly counters: ArbiterCounters
}

export interface ArbiterEndedState {
  readonly phase: 'ended'
  readonly counters: ArbiterCounters
}

export type ArbiterState =
  ArbiterIdleState | ArbiterWindowState | ArbiterGrantState | ArbiterEndedState

export interface UserCommittedInput {
  readonly kind: 'user_committed'
  readonly turnId: string
  readonly nowMs: number
  readonly seed: number
  readonly context: RoutingContext
  readonly eligiblePersonaIds: readonly PersonaId[]
}

export interface RequestInput {
  readonly kind: 'request'
  readonly request: TurnRequest
  readonly nowMs: number
}

export interface DeclinedInput {
  readonly kind: 'declined'
  readonly turnId: string
  readonly personaId: PersonaId
  readonly reason?: PersonaDeclineReason
  readonly nowMs: number
}

export interface PolicyFailedInput {
  readonly kind: 'policy_failed'
  readonly turnId: string
  readonly personaId: PersonaId
  readonly cause: PolicyFailureCause
  readonly nowMs: number
}

export interface PartialInput {
  readonly kind: 'partial'
  readonly grantId: string
  readonly text: string
  readonly sequence: number
  readonly nowMs: number
}

export interface UserBargeInInput {
  readonly kind: 'user_barge_in'
  readonly nowMs: number
}

export interface TickInput {
  readonly kind: 'tick'
  readonly nowMs: number
}

export interface ResponseEndedInput {
  readonly kind: 'response_ended'
  readonly grantId: string
  readonly outcome: 'completed' | 'cancelled' | 'failed'
  readonly nowMs: number
}

export interface CloseInput {
  readonly kind: 'close'
  readonly nowMs: number
}

export type ArbiterInput =
  | UserCommittedInput
  | RequestInput
  | DeclinedInput
  | PolicyFailedInput
  | PartialInput
  | UserBargeInInput
  | TickInput
  | ResponseEndedInput
  | CloseInput

export type EmitEventEffect = {
  readonly [Name in SessionEventName]: {
    readonly kind: 'emit_event'
    readonly type: Name
    readonly payload: EventPayloadFor<Name>
  }
}[SessionEventName]

export type ArbiterEffect =
  | EmitEventEffect
  | {
      readonly kind: 'start_generation'
      readonly grantId: string
      readonly personaId: PersonaId
    }
  | {
      readonly kind: 'cancel_generation'
      readonly grantId: string
      readonly reason: RevocationReason
    }
  | { readonly kind: 'close_session' }

export interface ArbiterResult {
  readonly state: ArbiterState
  readonly effects: readonly ArbiterEffect[]
}

import type {
  PersonaDeclineReason,
  PolicyFailureCause,
  RevocationReason,
  SessionEventName,
  SessionLanguage,
  TurnRequest,
} from './events.js'
import type { TextModelMessage, TextModelPort } from './model-port.js'

export type SessionArbiterEffect =
  | {
      readonly kind: 'emit_event'
      readonly type: SessionEventName
      readonly payload: unknown
    }
  | {
      readonly kind: 'start_generation'
      readonly grantId: string
      readonly personaId: string
    }
  | {
      readonly kind: 'cancel_generation'
      readonly grantId: string
      readonly reason: RevocationReason
    }
  | { readonly kind: 'close_session' }

export type SessionArbiterInput<Context = unknown> =
  | {
      readonly kind: 'user_committed'
      readonly turnId: string
      readonly nowMs: number
      readonly seed: number
      readonly context: Context
      readonly eligiblePersonaIds: readonly string[]
    }
  | {
      readonly kind: 'request'
      readonly request: TurnRequest
      readonly nowMs: number
    }
  | {
      readonly kind: 'declined'
      readonly turnId: string
      readonly personaId: string
      readonly reason?: PersonaDeclineReason
      readonly nowMs: number
    }
  | {
      readonly kind: 'policy_failed'
      readonly turnId: string
      readonly personaId: string
      readonly cause: PolicyFailureCause
      readonly nowMs: number
    }
  | {
      readonly kind: 'partial'
      readonly grantId: string
      readonly text: string
      readonly sequence: number
      readonly nowMs: number
    }
  | { readonly kind: 'user_barge_in'; readonly nowMs: number }
  | { readonly kind: 'tick'; readonly nowMs: number }
  | {
      readonly kind: 'response_ended'
      readonly grantId: string
      readonly outcome: 'completed' | 'cancelled' | 'failed'
      readonly nowMs: number
    }
  | { readonly kind: 'close'; readonly nowMs: number }

export interface SessionArbiterPort<State = unknown, Context = unknown> {
  readonly initialState: State
  reduce(
    state: State,
    input: SessionArbiterInput<Context>,
  ): {
    readonly state: State
    readonly effects: readonly SessionArbiterEffect[]
  }
}

export interface ConversationMessage extends TextModelMessage {
  readonly personaId?: string
}

export interface PersonaPolicyInput<Context = unknown> {
  readonly personaId: string
  readonly turnId: string
  readonly action: 'speak' | 'interject'
  readonly targetGrantId?: string
  readonly messages: readonly ConversationMessage[]
  readonly lang: SessionLanguage
  readonly locale?: string
  readonly context: Context
}

export type PersonaPolicyDecision =
  | { readonly kind: 'request'; readonly request: TurnRequest }
  | { readonly kind: 'decline'; readonly reason?: PersonaDeclineReason }

export interface PersonaTurnPolicy<Context = unknown> {
  decide(input: PersonaPolicyInput<Context>): PersonaPolicyDecision | Promise<PersonaPolicyDecision>
}

export interface PersonaSession {
  readonly personaId: string
  readonly model: TextModelPort
  readonly instructions?: readonly TextModelMessage[]
  readonly greetingInstructions?: readonly TextModelMessage[]
}

export interface TurnContextInput {
  readonly turnId: string
  readonly messages: readonly ConversationMessage[]
  readonly userText: string
}

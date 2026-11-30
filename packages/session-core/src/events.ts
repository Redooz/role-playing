import { z } from 'zod'

/**
 * Event and payload schemas for the shared event vocabulary in Architecture
 * Plan v5 §2.1 and the grant contract in §3.2.
 *
 * These are *wire* shapes: everything here must survive JSON serialization
 * unchanged so a transcript can be replayed byte-for-byte. Timestamps are therefore
 * ISO-8601 UTC strings, not `Date` instances, and every object is strict:
 * unknown fields are rejected rather than silently dropped. Adding a field is
 * an additive change covered by the versioning policy in `version.ts`.
 */

export const personaIdSchema = z.string().min(1)
export const turnIdSchema = z.string().min(1)
export const grantIdSchema = z.string().min(1)

export type PersonaId = z.infer<typeof personaIdSchema>
export type TurnId = z.infer<typeof turnIdSchema>
export type GrantId = z.infer<typeof grantIdSchema>

/**
 * Clock a session runs on. Replay and unit tests use `simulated`; a live text
 * session uses `wall`. The transcript writer records which one produced the run.
 */
export const clockModeSchema = z.enum(['simulated', 'wall'])

export type ClockMode = z.infer<typeof clockModeSchema>

/**
 * Languages the product supports. Declared here rather than imported from the
 * eval tasks so `session-core` stays the lower layer: the harness may depend on
 * the session model, never the other way round.
 */
export const sessionLanguageSchema = z.enum(['en', 'fr'])

export type SessionLanguage = z.infer<typeof sessionLanguageSchema>

/**
 * Token usage reported by a model adapter. Every field is optional: providers
 * differ, and a cancelled request may report nothing. `costUsd` is included only
 * when the provider reports enough to derive it; the driver never invents one.
 */
export const textModelUsageSchema = z.strictObject({
  inputTokens: z.int().nonnegative().optional(),
  outputTokens: z.int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
})

export type TextModelUsage = z.infer<typeof textModelUsageSchema>

/**
 * §3.2 `TurnGrant`. `expiresAt` is ISO-8601 UTC because the transcript record is
 * JSON; the engine converts from its (fake) clock before emitting `turn.granted`.
 */
export const turnGrantSchema = z.strictObject({
  turnId: turnIdSchema,
  grantId: grantIdSchema,
  personaId: personaIdSchema,
  expiresAt: z.iso.datetime({ offset: false }),
})

export type TurnGrant = z.infer<typeof turnGrantSchema>

/**
 * §3.2 `TurnRequest`. Scores are probabilities in `[0, 1]`.
 *
 * `targetGrantId` is only meaningful for `action: "interject"`, where §3.2/§3.4
 * make it required.
 */
export const turnRequestSchema = z
  .strictObject({
    turnId: turnIdSchema,
    personaId: personaIdSchema,
    action: z.enum(['speak', 'interject']),
    urgency: z.number().min(0).max(1),
    confidence: z.number().min(0).max(1),
    addressedByUser: z.boolean(),
    objectiveRelevance: z.number().min(0).max(1),
    targetGrantId: grantIdSchema.optional(),
  })
  .refine((request) => request.action !== 'interject' || request.targetGrantId !== undefined, {
    message: 'targetGrantId is required when action is "interject"',
    path: ['targetGrantId'],
  })

export type TurnRequest = z.infer<typeof turnRequestSchema>

/**
 * Why a grant was revoked. The plan requires the reason but does not enumerate
 * values; this list covers the transitions in §3.3–§3.5 and is part of the
 * schema we validate, not free text (free text could leak content into transcripts).
 */
export const revocationReasonSchema = z.enum([
  'completed',
  'cancelled',
  'timeout',
  'interrupted',
  'user_barge_in',
  'provider_failure',
  'session_completed',
])

export type RevocationReason = z.infer<typeof revocationReasonSchema>

/**
 * Why the turn was handed back to the user. Mirrors the §3.5 recovery matrix:
 * every persona declined, every policy failed, the agent-only streak cap was
 * reached, or the single replacement attempt also failed.
 */
export const userYieldReasonSchema = z.enum([
  'all_declined',
  'policy_timeout',
  'streak_cap',
  'replacement_failed',
])

export type UserYieldReason = z.infer<typeof userYieldReasonSchema>

/**
 * Why a persona declined the turn. These are content-free labels, not text:
 * the same vocabulary the routing policy uses, kept local so `session-core`
 * does not depend on the policy package.
 */
export const personaDeclineReasonSchema = z.enum([
  'no_contribution',
  'pause_would_benefit_user',
  'no_owner',
  'self_directed_move',
  'unresolved_owner',
  'not_owner',
])

export type PersonaDeclineReason = z.infer<typeof personaDeclineReasonSchema>

/** Why a policy call produced no decision. A failure is never a decline. */
export const policyFailureCauseSchema = z.enum(['timeout', 'error'])

export type PolicyFailureCause = z.infer<typeof policyFailureCauseSchema>

/** Why an in-flight response stopped; matches the revocation causes above. */
export const responseCancellationReasonSchema = z.enum([
  'interrupted',
  'user_barge_in',
  'timeout',
  'provider_failure',
  'revoked',
])

export type ResponseCancellationReason = z.infer<typeof responseCancellationReasonSchema>

/* ------------------------------------------------------------------------- */
/* §2.1 payloads                                                             */
/* ------------------------------------------------------------------------- */

/**
 * Opens a session. `sessionId` is minted once per process (M1) and is not the
 * suite `runId` or the run's execution id: those identify an eval run, this
 * identifies one process's conversation. `taskId` is present only when the
 * session runs a registered task.
 */
export const sessionStartedPayloadSchema = z.strictObject({
  sessionId: z.string().min(1),
  clockMode: clockModeSchema,
  lang: sessionLanguageSchema,
  taskId: z.string().min(1).optional(),
})

/**
 * The user began producing input (first keystroke in raw mode, first STT
 * partial later). It carries no text: the committed utterance does.
 */
export const userStartedSpeakingPayloadSchema = z.strictObject({})

export const userUtteranceCommittedPayloadSchema = z.strictObject({
  text: z.string(),
})

export const userBargeInPayloadSchema = z.strictObject({
  /** The grant the user talked over, when the engine already knows it. */
  targetGrantId: grantIdSchema.optional(),
})

/** `turn.opened` opens the bounded request window keyed by `turnId` (§3.3). */
export const turnOpenedPayloadSchema = z.strictObject({
  turnId: turnIdSchema,
})

export const personaRequestedTurnPayloadSchema = z.strictObject({
  request: turnRequestSchema,
})

export const personaDeclinedPayloadSchema = z.strictObject({
  turnId: turnIdSchema,
  personaId: personaIdSchema,
  /** Content-free reason; absent when the policy did not report one. */
  reason: personaDeclineReasonSchema.optional(),
})

/** §3.2: `turn.granted { grant }`. */
export const turnGrantedPayloadSchema = z.strictObject({
  grant: turnGrantSchema,
})

/** §3.2: `turn.revoked { grantId, reason }`. */
export const turnRevokedPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  reason: revocationReasonSchema,
})

/** §3.2: `turn.user_yielded { reason, cause? }`. */ export const turnUserYieldedPayloadSchema = z
  .strictObject({
    reason: userYieldReasonSchema,
    /**
     * Set for `policy_timeout`: `timeout` is a deadline, `error` is a provider,
     * transport or schema failure. It separates the two in the durable log.
     */
    cause: policyFailureCauseSchema.optional(),
  })
  .superRefine((payload, ctx) => {
    if (payload.cause !== undefined && payload.reason !== 'policy_timeout') {
      ctx.addIssue({
        code: 'custom',
        message: 'cause is only allowed when reason is "policy_timeout"',
        path: ['cause'],
      })
    }
  })

/** §3.2: `persona.response.*` always names the grant it is publishing under. */
export const personaResponseStartedPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
})

export const personaResponseChunkPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  text: z.string(),
  sequence: z.int().nonnegative(),
})

export const personaResponseCommittedPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  text: z.string(),
  /** Token usage when the adapter reported it; absent for canned replay. */
  usage: textModelUsageSchema.optional(),
})

export const personaResponseCancelledPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  reason: responseCancellationReasonSchema,
  /** Partial text is preserved as interrupted context (§2.1), never silently lost. */
  partialText: z.string().optional(),
  /**
   * Short, sanitized cause for the stop. It is bounded and never carries a raw
   * provider body, so a provider failure stays diagnosable without leaking
   * content into a transcript. Additive at schema 1.3.0.
   */
  detail: z.string().min(1).max(240).optional(),
})

/** §3.2/§3.4: partials carry per-response sequence numbers for stale detection. */
export const personaUtterancePartialPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  text: z.string(),
  sequence: z.int().nonnegative(),
})

/** No required payload beyond the event itself; session totals belong in evals. */
export const sessionCompletedPayloadSchema = z.strictObject({
  /**
   * Present only for a natural Director wrap-up. A manual close or EOF leaves
   * it absent, so a reader can tell an automatic ending from a user stop.
   */
  reason: z.literal('wrap_up').optional(),
})

/* ------------------------------------------------------------------------- */
/* V1 async Fast Director telemetry (schema 1.6.0)                            */
/* ------------------------------------------------------------------------- */

/** Tactical cue attached to the next persona turn. */
export const directorCueSchema = z.enum([
  'push_back',
  'probe',
  'clarify',
  'concede',
  'wrap_up',
  'neutral',
])

export type DirectorCue = z.infer<typeof directorCueSchema>

export const directorClosureSchema = z.enum(['none', 'wrap_up_next', 'already_closed'])

export type DirectorClosure = z.infer<typeof directorClosureSchema>

/** One accepted background decision. `phase` is the phase after it is applied. */
export const directorDecisionPayloadSchema = z.strictObject({
  phase: z.string().min(1).optional(),
  cue: directorCueSchema,
  /** Optional single-line pushback note; content-bearing, so restricted. */
  cueNote: z.string().min(1).max(60).optional(),
  closure: directorClosureSchema,
  latencyMs: z.number().nonnegative(),
  modelId: z.string().min(1),
})

export type DirectorDecisionPayload = z.infer<typeof directorDecisionPayloadSchema>

/** Why a background decision was not applied. Content-free by construction. */
export const directorFallbackPayloadSchema = z.strictObject({
  reason: z.enum(['timeout', 'provider_error', 'invalid_output', 'stale_dropped']),
  latencyMs: z.number().nonnegative(),
  modelId: z.string().min(1),
})

export type DirectorFallbackPayload = z.infer<typeof directorFallbackPayloadSchema>

/* ------------------------------------------------------------------------- */
/* Event name → payload schema                                               */
/* ------------------------------------------------------------------------- */

/**
 * The complete §2.1 vocabulary. Keys are the exact event names; tools that only
 * need to check "is this kind an event?" use `isSessionEventName`.
 */
export const eventPayloadSchemas = {
  'session.started': sessionStartedPayloadSchema,
  'user.started_speaking': userStartedSpeakingPayloadSchema,
  'user.utterance.committed': userUtteranceCommittedPayloadSchema,
  'user.barge_in': userBargeInPayloadSchema,
  'persona.utterance.partial': personaUtterancePartialPayloadSchema,
  'turn.opened': turnOpenedPayloadSchema,
  'persona.requested_turn': personaRequestedTurnPayloadSchema,
  'persona.declined': personaDeclinedPayloadSchema,
  'turn.granted': turnGrantedPayloadSchema,
  'turn.revoked': turnRevokedPayloadSchema,
  'turn.user_yielded': turnUserYieldedPayloadSchema,
  'persona.response.started': personaResponseStartedPayloadSchema,
  'persona.response.chunk': personaResponseChunkPayloadSchema,
  'persona.response.committed': personaResponseCommittedPayloadSchema,
  'persona.response.cancelled': personaResponseCancelledPayloadSchema,
  'director.decision': directorDecisionPayloadSchema,
  'director.fallback': directorFallbackPayloadSchema,
  'session.completed': sessionCompletedPayloadSchema,
} as const

export type SessionEventName = keyof typeof eventPayloadSchemas

/** Payload type for one event name, inferred from its Zod schema. */
export type EventPayloadFor<Name extends SessionEventName> = z.infer<
  (typeof eventPayloadSchemas)[Name]
>

/** Union of every event payload. */
export type SessionEventPayload = EventPayloadFor<SessionEventName>

/** Payload types keyed by the exact event name. */
export type SessionEventPayloadMap = {
  [Name in SessionEventName]: EventPayloadFor<Name>
}

/**
 * Discriminated union of all events. The discriminator is `type` and the
 * validated payload sits under `payload`, matching `TranscriptRecord.kind`/`payload`.
 */
export const sessionEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('session.started'),
    payload: sessionStartedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('user.started_speaking'),
    payload: userStartedSpeakingPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('user.utterance.committed'),
    payload: userUtteranceCommittedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('user.barge_in'),
    payload: userBargeInPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.utterance.partial'),
    payload: personaUtterancePartialPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('turn.opened'),
    payload: turnOpenedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.requested_turn'),
    payload: personaRequestedTurnPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.declined'),
    payload: personaDeclinedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('turn.granted'),
    payload: turnGrantedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('turn.revoked'),
    payload: turnRevokedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('turn.user_yielded'),
    payload: turnUserYieldedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.response.started'),
    payload: personaResponseStartedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.response.chunk'),
    payload: personaResponseChunkPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.response.committed'),
    payload: personaResponseCommittedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('persona.response.cancelled'),
    payload: personaResponseCancelledPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('director.decision'),
    payload: directorDecisionPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('director.fallback'),
    payload: directorFallbackPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('session.completed'),
    payload: sessionCompletedPayloadSchema,
  }),
])

export type SessionEvent = z.infer<typeof sessionEventSchema>

/** Narrow the event union to one event name (used by guards and the engine). */
export type SessionEventOf<Name extends SessionEventName> = Extract<SessionEvent, { type: Name }>

/** Event names in §2.1 order. */
export const sessionEventNames = Object.keys(eventPayloadSchemas) as readonly SessionEventName[]

/** Runtime check that `kind` is one of the §2.1 event names. */
export function isSessionEventName(kind: string): kind is SessionEventName {
  return Object.hasOwn(eventPayloadSchemas, kind)
}

/** Parse and validate an event from untrusted input (tasks, JSONL transcripts). */
export function parseSessionEvent(input: unknown): SessionEvent {
  return sessionEventSchema.parse(input)
}

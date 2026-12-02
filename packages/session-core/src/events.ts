import { z } from 'zod'

export const personaIdSchema = z.string().min(1)
export const turnIdSchema = z.string().min(1)
export const grantIdSchema = z.string().min(1)

export type PersonaId = z.infer<typeof personaIdSchema>
export type TurnId = z.infer<typeof turnIdSchema>
export type GrantId = z.infer<typeof grantIdSchema>

export const clockModeSchema = z.enum(['simulated', 'wall'])

export type ClockMode = z.infer<typeof clockModeSchema>

export const sessionLanguageSchema = z.enum(['en', 'fr'])

export type SessionLanguage = z.infer<typeof sessionLanguageSchema>

export const textModelUsageSchema = z.strictObject({
  inputTokens: z.int().nonnegative().optional(),
  outputTokens: z.int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
})

export type TextModelUsage = z.infer<typeof textModelUsageSchema>

export const turnGrantSchema = z.strictObject({
  turnId: turnIdSchema,
  grantId: grantIdSchema,
  personaId: personaIdSchema,
  expiresAt: z.iso.datetime({ offset: false }),
})

export type TurnGrant = z.infer<typeof turnGrantSchema>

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

export const userYieldReasonSchema = z.enum([
  'all_declined',
  'policy_timeout',
  'streak_cap',
  'replacement_failed',
])

export type UserYieldReason = z.infer<typeof userYieldReasonSchema>

export const personaDeclineReasonSchema = z.enum([
  'no_contribution',
  'pause_would_benefit_user',
  'no_owner',
  'self_directed_move',
  'unresolved_owner',
  'not_owner',
])

export type PersonaDeclineReason = z.infer<typeof personaDeclineReasonSchema>

export const policyFailureCauseSchema = z.enum(['timeout', 'error'])

export type PolicyFailureCause = z.infer<typeof policyFailureCauseSchema>

export const responseCancellationReasonSchema = z.enum([
  'interrupted',
  'user_barge_in',
  'timeout',
  'provider_failure',
  'revoked',
])

export type ResponseCancellationReason = z.infer<typeof responseCancellationReasonSchema>

export const sessionStartedPayloadSchema = z.strictObject({
  sessionId: z.string().min(1),
  clockMode: clockModeSchema,
  lang: sessionLanguageSchema,
  taskId: z.string().min(1).optional(),
})

export const userStartedSpeakingPayloadSchema = z.strictObject({})

export const userUtteranceCommittedPayloadSchema = z.strictObject({
  text: z.string(),
})

export const userBargeInPayloadSchema = z.strictObject({
  targetGrantId: grantIdSchema.optional(),
})

export const turnOpenedPayloadSchema = z.strictObject({
  turnId: turnIdSchema,
})

export const personaRequestedTurnPayloadSchema = z.strictObject({
  request: turnRequestSchema,
})

export const personaDeclinedPayloadSchema = z.strictObject({
  turnId: turnIdSchema,
  personaId: personaIdSchema,
  reason: personaDeclineReasonSchema.optional(),
})

export const turnGrantedPayloadSchema = z.strictObject({
  grant: turnGrantSchema,
})

export const turnRevokedPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  reason: revocationReasonSchema,
})

export const turnUserYieldedPayloadSchema = z
  .strictObject({
    reason: userYieldReasonSchema,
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
  usage: textModelUsageSchema.optional(),
})

export const personaResponseCancelledPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  reason: responseCancellationReasonSchema,
  partialText: z.string().optional(),
  detail: z.string().min(1).max(240).optional(),
})

export const personaUtterancePartialPayloadSchema = z.strictObject({
  grantId: grantIdSchema,
  text: z.string(),
  sequence: z.int().nonnegative(),
})

export const sessionCompletedPayloadSchema = z.strictObject({
  reason: z.literal('wrap_up').optional(),
})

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

export const directorDecisionPayloadSchema = z.strictObject({
  phase: z.string().min(1).optional(),
  cue: directorCueSchema,
  cueNote: z.string().min(1).max(60).optional(),
  closure: directorClosureSchema,
  latencyMs: z.number().nonnegative(),
  modelId: z.string().min(1),
})

export type DirectorDecisionPayload = z.infer<typeof directorDecisionPayloadSchema>

export const directorFallbackPayloadSchema = z.strictObject({
  reason: z.enum(['timeout', 'provider_error', 'invalid_output', 'stale_dropped']),
  latencyMs: z.number().nonnegative(),
  modelId: z.string().min(1),
})

export type DirectorFallbackPayload = z.infer<typeof directorFallbackPayloadSchema>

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

export type EventPayloadFor<Name extends SessionEventName> = z.infer<
  (typeof eventPayloadSchemas)[Name]
>

export type SessionEventPayload = EventPayloadFor<SessionEventName>

export type SessionEventPayloadMap = {
  [Name in SessionEventName]: EventPayloadFor<Name>
}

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

export type SessionEventOf<Name extends SessionEventName> = Extract<SessionEvent, { type: Name }>

export const sessionEventNames = Object.keys(eventPayloadSchemas) as readonly SessionEventName[]

export function isSessionEventName(kind: string): kind is SessionEventName {
  return Object.hasOwn(eventPayloadSchemas, kind)
}

export function parseSessionEvent(input: unknown): SessionEvent {
  return sessionEventSchema.parse(input)
}

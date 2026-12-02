import { routingContextSchema } from '@rp/routing-policy'
import {
  grantIdSchema,
  personaDeclineReasonSchema,
  personaIdSchema,
  policyFailureCauseSchema,
  turnIdSchema,
  turnRequestSchema,
} from '@rp/session-core'
import { z } from 'zod'
import type { TurnArbiterConfig } from './config.js'
import type { ArbiterInput } from './types.js'

export const MAX_TIME_VALUE_MS = 8_640_000_000_000_000

export function isUsableClock(nowMs: number, config: TurnArbiterConfig): boolean {
  const longestLifetime = Math.max(
    config.requestWindowMs,
    config.grantTtlMs,
    config.minHoldMs + config.interjectExpiryMs,
  )
  if (!Number.isFinite(longestLifetime)) return false

  return Math.abs(nowMs) <= MAX_TIME_VALUE_MS - longestLifetime
}

const userCommittedSchema = z.strictObject({
  kind: z.literal('user_committed'),
  turnId: turnIdSchema,
  nowMs: z.number(),
  seed: z.number(),
  context: routingContextSchema,
  eligiblePersonaIds: z.array(personaIdSchema),
})

const requestInputSchema = z.strictObject({
  kind: z.literal('request'),
  request: turnRequestSchema,
  nowMs: z.number(),
})

const declinedSchema = z.strictObject({
  kind: z.literal('declined'),
  turnId: turnIdSchema,
  personaId: personaIdSchema,
  reason: personaDeclineReasonSchema.optional().catch(undefined),
  nowMs: z.number(),
})

const policyFailedSchema = z.strictObject({
  kind: z.literal('policy_failed'),
  turnId: turnIdSchema,
  personaId: personaIdSchema,
  cause: policyFailureCauseSchema,
  nowMs: z.number(),
})

const partialSchema = z.strictObject({
  kind: z.literal('partial'),
  grantId: grantIdSchema,
  text: z.string(),
  sequence: z.int().nonnegative(),
  nowMs: z.number(),
})

const userBargeInSchema = z.strictObject({
  kind: z.literal('user_barge_in'),
  nowMs: z.number(),
})

const tickSchema = z.strictObject({
  kind: z.literal('tick'),
  nowMs: z.number(),
})

const responseEndedSchema = z.strictObject({
  kind: z.literal('response_ended'),
  grantId: grantIdSchema,
  outcome: z.enum(['completed', 'cancelled', 'failed']),
  nowMs: z.number(),
})

const closeSchema = z.strictObject({
  kind: z.literal('close'),
  nowMs: z.number(),
})

const arbiterInputSchema = z.discriminatedUnion('kind', [
  userCommittedSchema,
  requestInputSchema,
  declinedSchema,
  policyFailedSchema,
  partialSchema,
  userBargeInSchema,
  tickSchema,
  responseEndedSchema,
  closeSchema,
])

export function parseArbiterInput(
  input: unknown,
  config: TurnArbiterConfig,
): ArbiterInput | undefined {
  const parsed = arbiterInputSchema.safeParse(input)
  if (!parsed.success) return undefined
  if (!isUsableClock(parsed.data.nowMs, config)) return undefined

  return parsed.data
}

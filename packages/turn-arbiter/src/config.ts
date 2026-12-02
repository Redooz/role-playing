import { z } from 'zod'

export const TURN_ARBITER_CONFIG_VERSION = 'm3b-turn-arbiter-config-v2'

export const turnArbiterConfigSchema = z.strictObject({
  requestWindowMs: z.int().positive().default(1_500),
  grantTtlMs: z.int().positive().default(60_000),
  minHoldMs: z.int().nonnegative().default(800),
  interjectExpiryMs: z.int().positive().default(1_000),
  interjectCooldownMs: z.int().nonnegative().default(3_000),
  streakCap: z.int().nonnegative().default(2),
  replacementAttempts: z.int().nonnegative().default(1),
  maxConsecutiveFailures: z.int().positive().default(2),
})

export type TurnArbiterConfig = z.infer<typeof turnArbiterConfigSchema>

export function parseTurnArbiterConfig(value: unknown = {}): TurnArbiterConfig {
  return turnArbiterConfigSchema.parse(value)
}

export const DEFAULT_TURN_ARBITER_CONFIG: TurnArbiterConfig =
  Object.freeze(parseTurnArbiterConfig())

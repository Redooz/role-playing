import { DEFAULT_TURN_ARBITER_CONFIG, TURN_ARBITER_CONFIG_VERSION } from '@rp/turn-arbiter'
import { SHADOW_DEADLINE_MS } from './shadow.js'

export const M3B_BUDGET_VERSION = 'm3b-budgets-v1'

export const M3B_BUDGETS = Object.freeze({
  version: M3B_BUDGET_VERSION,
  arbiterConfigVersion: TURN_ARBITER_CONFIG_VERSION,
  turnArbiter: Object.freeze({ ...DEFAULT_TURN_ARBITER_CONFIG }),
  live: Object.freeze({
    rounds: 3,
    tasksPerLanguage: 12,
    holdoutPerLanguage: 6,
    minimumDetectableEffect: 0.2,
    maxTrialMs: 180_000,
    shadowDeadlineMs: SHADOW_DEADLINE_MS,
    costCapUsd: 5,
  }),
})

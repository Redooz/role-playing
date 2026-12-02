import { hashValue } from '@rp/shared'
import type { TurnRequest } from '@rp/session-core'
import { lastPersonaTurnIndexes } from './features.js'
import type { RoutingContext } from './schemas.js'

export function compareTurnRequests(
  context: RoutingContext,
  left: TurnRequest,
  right: TurnRequest,
  seed: number,
): number {
  if (left.addressedByUser !== right.addressedByUser) return left.addressedByUser ? -1 : 1

  if (left.objectiveRelevance !== right.objectiveRelevance) {
    return right.objectiveRelevance - left.objectiveRelevance
  }

  if (left.urgency !== right.urgency) return right.urgency - left.urgency

  const lastSpoke = lastPersonaTurnIndexes(context)
  const leftLast = lastSpoke.get(left.personaId) ?? -1
  const rightLast = lastSpoke.get(right.personaId) ?? -1
  if (leftLast !== rightLast) return leftLast - rightLast

  const leftTie = hashValue({ seed, turnId: context.turnId, personaId: left.personaId })
  const rightTie = hashValue({ seed, turnId: context.turnId, personaId: right.personaId })
  return leftTie.localeCompare(rightTie)
}

export function rankTurnRequests(
  context: RoutingContext,
  requests: readonly TurnRequest[],
  seed: number,
): readonly TurnRequest[] {
  return [...requests].sort((left, right) => compareTurnRequests(context, left, right, seed))
}

import type { RoutingContext } from './schemas.js'

export interface CentralJudgmentInput {
  readonly anyoneWarranted: number
  readonly selectedPersonaId: string
}

export type CentralJudgmentResult =
  | {
      readonly ok: true
      readonly anyoneWarranted: number
      readonly selectedPersonaId: string
    }
  | {
      readonly ok: false
      readonly reason: 'invalid_probability' | 'unknown_persona'
    }

export function interpretCentralJudgment(
  input: CentralJudgmentInput,
  eligiblePersonaIds: readonly string[],
): CentralJudgmentResult {
  if (
    !Number.isFinite(input.anyoneWarranted) ||
    input.anyoneWarranted < 0 ||
    input.anyoneWarranted > 1
  ) {
    return { ok: false, reason: 'invalid_probability' }
  }
  if (!eligiblePersonaIds.includes(input.selectedPersonaId)) {
    return { ok: false, reason: 'unknown_persona' }
  }
  return {
    ok: true,
    anyoneWarranted: input.anyoneWarranted,
    selectedPersonaId: input.selectedPersonaId,
  }
}

export function interpretCentralJudgmentForContext(
  context: RoutingContext,
  input: CentralJudgmentInput,
): CentralJudgmentResult {
  return interpretCentralJudgment(
    input,
    context.personas.map((persona) => persona.id),
  )
}

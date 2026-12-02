import type {
  PersonaPolicyDecision,
  PersonaPolicyInput,
  PersonaTurnPolicy,
} from './arbiter-port.js'
import type { TurnRequest } from './events.js'

export type PolicyOutcome =
  | { readonly kind: 'decision'; readonly decision: PersonaPolicyDecision }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'error' }

export async function decideWithin<Context>(
  policy: PersonaTurnPolicy<Context>,
  input: PersonaPolicyInput<Context>,
  timeoutMs: number,
): Promise<PolicyOutcome> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<PolicyOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs)
  })

  try {
    return await Promise.race([
      Promise.resolve(policy.decide(input)).then((decision): PolicyOutcome => ({
        kind: 'decision',
        decision,
      })),
      timeout,
    ])
  } catch {
    return { kind: 'error' }
  } finally {
    clearTimeout(timer)
  }
}

export function speakRequestFor(
  turnId: string,
  personaId: string,
  decision: PersonaPolicyDecision,
): TurnRequest | undefined {
  if (decision.kind !== 'request') return undefined
  const request = decision.request
  if (request.turnId !== turnId || request.personaId !== personaId) return undefined
  return request.action === 'speak' ? request : undefined
}

export function interjectRequestFor(
  turnId: string,
  personaId: string,
  grantId: string,
  decision: PersonaPolicyDecision,
): TurnRequest | undefined {
  if (decision.kind !== 'request') return undefined
  const request = decision.request
  if (
    request.turnId !== turnId ||
    request.personaId !== personaId ||
    request.action !== 'interject' ||
    request.targetGrantId !== grantId
  ) {
    return undefined
  }
  return request
}

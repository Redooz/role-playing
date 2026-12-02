export type RoutingRequest = 'auto' | 'det-persona'
export type RoutingChoice = 'jev-central' | 'det-persona'

export const ROUTING_REQUESTS: readonly RoutingRequest[] = ['auto', 'det-persona']

export interface RoutingChoiceInput {
  readonly requested: RoutingRequest
  readonly provider: 'canned' | 'live'
  readonly lang: 'en' | 'fr'
  readonly personaCount: number
  readonly hasRouterKey: boolean
}

export interface RoutingDecisionChoice {
  readonly choice: RoutingChoice
  readonly warning?: 'missing-openrouter-key'
}

function parseRequest(value: string | undefined): RoutingRequest {
  const request = value ?? 'auto'
  if (request !== 'auto' && request !== 'det-persona') {
    throw new Error(`--routing must be "auto" or "det-persona", got "${request}"`)
  }
  return request
}

export function routingRequestFrom(value: string | undefined): RoutingRequest {
  return parseRequest(value)
}

function isEnglishLiveMultiPersona(input: RoutingChoiceInput): boolean {
  return input.provider === 'live' && input.lang === 'en' && input.personaCount > 1
}

export function routingChoiceFor(input: RoutingChoiceInput): RoutingDecisionChoice {
  if (input.requested === 'det-persona' || !isEnglishLiveMultiPersona(input)) {
    return { choice: 'det-persona' }
  }
  return input.hasRouterKey
    ? { choice: 'jev-central' }
    : { choice: 'det-persona', warning: 'missing-openrouter-key' }
}

import { containsRoutingTerm, lastUserUtterance } from './features.js'
import type { RoutingContext, RoutingOwner } from './schemas.js'

export function matchedOwners(
  context: RoutingContext,
  utterance = lastUserUtterance(context),
): readonly RoutingOwner[] {
  return context.owners.filter((owner) =>
    owner.keywords.some((keyword) => containsRoutingTerm(utterance, keyword, context.lang)),
  )
}

export function ownerPersonaIds(
  context: RoutingContext,
  utterance = lastUserUtterance(context),
): readonly string[] {
  const matched = new Set(matchedOwners(context, utterance).flatMap((owner) => owner.personaIds))
  return context.personas.filter((persona) => matched.has(persona.id)).map((persona) => persona.id)
}

export type OwnerSelection =
  | { readonly kind: 'none' }
  | { readonly kind: 'unique'; readonly personaId: string }
  | { readonly kind: 'addressed'; readonly personaId: string }
  | { readonly kind: 'pair'; readonly personaIds: readonly [string, string] }
  | { readonly kind: 'unresolved'; readonly personaIds: readonly string[] }

function declaredPair(
  context: RoutingContext,
  personaIds: readonly string[],
  utterance: string,
): OwnerSelection {
  const pair =
    personaIds.length === 2
      ? matchedOwners(context, utterance).find((owner) => owner.personaIds.length === 2)
      : undefined
  return pair === undefined
    ? { kind: 'unresolved', personaIds }
    : { kind: 'pair', personaIds: [pair.personaIds[0]!, pair.personaIds[1]!] }
}

export function selectOwner(
  context: RoutingContext,
  addressedPersonaIds: readonly string[],
  utterance = lastUserUtterance(context),
): OwnerSelection {
  const personaIds = ownerPersonaIds(context, utterance)
  if (personaIds.length === 0) return { kind: 'none' }
  if (personaIds.length === 1) return { kind: 'unique', personaId: personaIds[0]! }

  const addressed = addressedPersonaIds.filter((personaId) => personaIds.includes(personaId))
  if (addressed.length === 1) return { kind: 'addressed', personaId: addressed[0]! }

  return declaredPair(context, personaIds, utterance)
}

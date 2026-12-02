import { canonicalizeLocale } from '@rp/shared'
import type { PersonaSpec, PersonaVariant } from './persona.js'

export class PersonaVariantMissingError extends Error {
  readonly personaId: string
  readonly locale: string

  constructor(personaId: string, locale: string) {
    super(
      `persona "${personaId}" has no variant for locale "${locale}"; a missing locale is a hard error, not a fallback`,
    )
    this.name = 'PersonaVariantMissingError'
    this.personaId = personaId
    this.locale = locale
  }
}

export function personaVariant(persona: PersonaSpec, locale: string): PersonaVariant {
  const canonical = canonicalizeLocale(locale)
  const variant = persona.variants[canonical]
  if (variant === undefined) throw new PersonaVariantMissingError(persona.id, canonical)
  return variant
}

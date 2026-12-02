export const SEEDED_LOCALES = ['en', 'fr', 'en-GB', 'fr-CA'] as const

export type SeededLocale = (typeof SEEDED_LOCALES)[number]

export const BASE_LANGUAGES = ['en', 'fr'] as const

export type BaseLanguage = (typeof BASE_LANGUAGES)[number]

export type LocaleTag = string

export class LocaleTagError extends Error {
  readonly tag: string

  constructor(tag: string, message: string) {
    super(message)
    this.name = 'LocaleTagError'
    this.tag = tag
  }
}

export function isBaseLanguage(value: string): value is BaseLanguage {
  return (BASE_LANGUAGES as readonly string[]).includes(value)
}

export function canonicalizeLocale(tag: string): LocaleTag {
  const trimmed = tag.trim()
  if (trimmed === '') throw new LocaleTagError(tag, 'a locale tag must not be empty')
  if (trimmed.toLowerCase() === 'en-uk') {
    throw new LocaleTagError(tag, 'en-UK is not a valid region tag; use en-GB')
  }

  let canonical: string | undefined
  try {
    canonical = Intl.getCanonicalLocales(trimmed)[0]
  } catch (error) {
    throw new LocaleTagError(
      tag,
      `"${tag}" is not a valid BCP 47 locale tag: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  if (canonical === undefined) {
    throw new LocaleTagError(tag, `"${tag}" is not a valid BCP 47 locale tag`)
  }

  const language = baseLanguageOfLocale(canonical)
  if (!isBaseLanguage(language)) {
    throw new LocaleTagError(
      tag,
      `locale "${canonical}" has base language "${language}", but the product supports only en and fr`,
    )
  }

  return canonical
}

export function tryCanonicalizeLocale(tag: string): LocaleTag | undefined {
  try {
    return canonicalizeLocale(tag)
  } catch {
    return undefined
  }
}

export function baseLanguageOfLocale(tag: string): string {
  return new Intl.Locale(tag).language
}

export function localeMatchesLanguage(locale: string, language: BaseLanguage): boolean {
  return baseLanguageOfLocale(locale) === language
}

export function sameLocale(left: string, right: string): boolean {
  return canonicalizeLocale(left) === canonicalizeLocale(right)
}

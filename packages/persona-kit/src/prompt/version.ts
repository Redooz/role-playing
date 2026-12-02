import type { PersonaVoice } from '../persona.js'

export const PROMPT_TEMPLATE_VERSION = 'm2-prompt-v3'

export const GEMMA_PROMPT_TEMPLATE_VERSION = 'm2-prompt-gemma-v3'

export const PROMPT_STYLES = ['harmony', 'gemma'] as const

export type PromptStyle = (typeof PROMPT_STYLES)[number]

export const DEFAULT_PROMPT_STYLE: PromptStyle = 'harmony'

export function promptVersionForStyle(style: PromptStyle): string {
  return style === 'gemma' ? GEMMA_PROMPT_TEMPLATE_VERSION : PROMPT_TEMPLATE_VERSION
}

export const PROMPT_KNOWLEDGE_CUTOFF = '2024-06'

export type ReasoningEffort = 'low' | 'medium' | 'high'

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'low'

export const PERSONA_GENERATION_PARAMETERS = {
  temperature: 0.6,
  topP: 0.95,
  maxCompletionTokens: 512,
  reasoningEffort: DEFAULT_REASONING_EFFORT,
  includeReasoning: false,
} as const

export const LOCALE_CONVENTIONS: Readonly<Record<string, readonly string[]>> = {
  en: ['Use region-neutral English.', 'Keep spelling and vocabulary consistent within one reply.'],
  'en-GB': [
    'Use British English spelling: organise, prioritise, colour, centre.',
    'Prefer British workplace phrasing such as "sort out", "booked" and "afterwards".',
    'Write dates as day month year, for example 6 November.',
  ],
  fr: [
    'Utilisez un français standard.',
    'Utilisez la ponctuation française, avec une espace avant les deux-points et le point d’interrogation.',
  ],
  'fr-CA': [
    'Utilisez le français québécois courant : courriel, échéancier, fin de semaine, rencontre.',
    'Évitez les anglicismes inutiles et les tournures proprement européennes.',
  ],
}

export const FRENCH_REGISTER_CONVENTIONS: Readonly<Record<PersonaVoice['formality'], string>> = {
  informal: 'Employez « tu » avec la personne et gardez ce registre pendant toute la conversation.',
  neutral:
    'Employez « vous » avec la personne et gardez ce registre pendant toute la conversation.',
  formal: 'Employez « vous » avec la personne et gardez ce registre pendant toute la conversation.',
}

export function registerConventions(
  lang: 'en' | 'fr',
  formality: PersonaVoice['formality'],
): readonly string[] {
  return lang === 'fr' ? [FRENCH_REGISTER_CONVENTIONS[formality]] : []
}

export const BASE_LANGUAGE_CONVENTIONS: Readonly<Record<'en' | 'fr', readonly string[]>> = {
  en: ['Reply in English only.', 'Do not switch language because the learner does.'],
  fr: ['Répondez uniquement en français.', 'Ne changez pas de langue si l’apprenant le fait.'],
}

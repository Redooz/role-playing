const STOP_WORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'what',
  'when',
  'where',
  'which',
  'while',
  'into',
  'your',
  'you',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'can',
  'could',
  'would',
  'should',
  'les',
  'des',
  'une',
  'aux',
  'avec',
  'pour',
  'dans',
  'sur',
  'est',
  'sont',
  'que',
  'qui',
  'quoi',
  'dont',
  'plus',
  'pas',
  'par',
  'vos',
  'votre',
  'son',
  'ses',
  'leur',
])

export function normalizeKeywordText(text: string, lang: 'en' | 'fr'): string {
  return text.normalize('NFKC').toLocaleLowerCase(lang)
}

export function tokens(text: string, lang: 'en' | 'fr'): string[] {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase(lang)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
}

export function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.trim() !== ''))]
}

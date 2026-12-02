export interface SpeechTextStats {
  readonly markdownCount: number
  readonly emojiCount: number
  readonly emptyAfterFilter: boolean
}

export interface SpeechTextAnalysis extends SpeechTextStats {
  readonly text: string
}

const EMOJI_PATTERN =
  /(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?\p{Emoji_Modifier}?)*)/gu

const EMOJI_RESIDUE_PATTERN = /[\uFE0E\uFE0F\u200D]/gu

interface ReplaceResult {
  readonly text: string
  readonly count: number
}

function replaceAll(text: string, pattern: RegExp, replacement: string): ReplaceResult {
  let count = 0
  const next = text.replace(pattern, () => {
    count += 1
    return replacement
  })
  return { text: next, count }
}

function replaceWithGroups(text: string, pattern: RegExp): ReplaceResult {
  let count = 0
  const next = text.replace(pattern, (...args: unknown[]) => {
    count += 1
    const groups = args.slice(0, -2) as string[]
    return groups[1] ?? ''
  })
  return { text: next, count }
}

export function stripMarkdown(input: string): ReplaceResult {
  let text = input
  let count = 0

  const apply = (result: ReplaceResult): void => {
    text = result.text
    count += result.count
  }

  apply(replaceAll(text, /```[\s\S]*?```/g, ''))
  apply(replaceAll(text, /~~~[\s\S]*?~~~/g, ''))
  apply(replaceWithGroups(text, /`([^`\n]+)`/g))

  apply(replaceWithGroups(text, /!\[([^\]]*)\]\([^)]*\)/g))
  apply(replaceWithGroups(text, /\[([^\]]+)\]\([^)]*\)/g))
  apply(replaceWithGroups(text, /\[([^\]]+)\]\[[^\]]*\]/g))

  apply(replaceAll(text, /^[ \t]{0,3}#{1,6}[ \t]+/gm, ''))
  apply(replaceAll(text, /^[ \t]{0,3}>[ \t]?/gm, ''))
  apply(replaceAll(text, /^[ \t]{0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+/gm, ''))

  apply(
    replaceAll(text, /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm, ''),
  )
  apply(replaceAll(text, /^[ \t]*.*\|.*\|.*$/gm, ''))

  apply(replaceWithGroups(text, /\*\*(?=\S)([\s\S]*?\S)\*\*/g))
  apply(replaceWithGroups(text, /__(?=\S)([\s\S]*?\S)__/g))
  apply(replaceWithGroups(text, /~~(?=\S)([\s\S]*?\S)~~/g))
  apply(replaceWithGroups(text, /(?<![*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g))
  apply(replaceWithGroups(text, /(?<![\w])_(?=\S)([^_\n]*?\S)_(?![\w])/g))

  apply(replaceAll(text, /<\/?[A-Za-z][^>]*>/g, ''))
  apply(replaceWithGroups(text, /\\([\\`*_{}[\]()#+\-.!>|~])/g))

  return { text: normalizeWhitespace(text), count }
}

export function stripEmoji(input: string): ReplaceResult {
  const removed = replaceAll(input, EMOJI_PATTERN, '')
  const residue = replaceAll(removed.text, EMOJI_RESIDUE_PATTERN, '')
  return { text: residue.text, count: removed.count }
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ +([.,])(?=\s|$)/g, '$1')
    .trim()
}

export function analyzeSpeechText(input: string): SpeechTextAnalysis {
  const markdown = stripMarkdown(input)
  const emoji = stripEmoji(markdown.text)
  const text = normalizeWhitespace(emoji.text)
  return {
    text,
    markdownCount: markdown.count,
    emojiCount: emoji.count,
    emptyAfterFilter: text.length === 0,
  }
}

export function sanitizeSpeechText(input: string): string {
  return analyzeSpeechText(input).text
}

export function countEmoji(input: string): number {
  return [...input.matchAll(EMOJI_PATTERN)].length
}

export function countMarkdown(input: string): number {
  return stripMarkdown(input).count
}

const MAX_BUFFER_CHARS = 320
const TAIL_GUARD_CHARS = 48

const SENTENCE_BOUNDARY = /[.!?…](?:["'”’)\]]*)\s+/g
const NEWLINE_BOUNDARY = /\n+/g

function lastBoundary(buffer: string): number {
  let end = 0
  for (const pattern of [SENTENCE_BOUNDARY, NEWLINE_BOUNDARY]) {
    pattern.lastIndex = 0
    for (const match of buffer.matchAll(pattern)) {
      const candidate = (match.index ?? 0) + match[0].length
      if (candidate > end) end = candidate
    }
  }
  return end
}

export class SpeechTextFilter {
  #buffer = ''
  #markdownCount = 0
  #emojiCount = 0
  #emitted = ''

  push(chunk: string): string {
    if (chunk.length === 0) return ''
    this.#buffer += chunk

    let cut = lastBoundary(this.#buffer)
    if (cut === 0 && this.#buffer.length > MAX_BUFFER_CHARS) {
      const limit = this.#buffer.length - TAIL_GUARD_CHARS
      const whitespace = this.#buffer.lastIndexOf(' ', limit)
      cut = whitespace > 0 ? whitespace + 1 : 0
    }

    if (cut === 0) return ''
    return this.#emit(this.#buffer.slice(0, cut), false)
  }

  flush(): string {
    if (this.#buffer.length === 0) return ''
    return this.#emit(this.#buffer, true)
  }

  stats(): SpeechTextStats {
    return {
      markdownCount: this.#markdownCount,
      emojiCount: this.#emojiCount,
      emptyAfterFilter: this.#emitted.trim().length === 0,
    }
  }

  #emit(segment: string, last: boolean): string {
    const analysis = analyzeSpeechText(segment)
    this.#markdownCount += analysis.markdownCount
    this.#emojiCount += analysis.emojiCount
    this.#buffer = last ? '' : this.#buffer.slice(segment.length)

    if (analysis.text.length === 0) return ''
    const requiresSpace =
      this.#emitted.length > 0 && !/\s$/.test(this.#emitted) && !segment.startsWith('\n')
    const output = requiresSpace ? ` ${analysis.text}` : analysis.text
    this.#emitted += output
    return output
  }
}

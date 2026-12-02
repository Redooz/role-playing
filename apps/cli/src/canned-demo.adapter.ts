import type { TextModelChunk, TextModelPort } from '@rp/session-core'

export const CANNED_DEMO_LABEL = 'canned/demo'

const DEFAULT_REPLY =
  'This is canned demo output. Add GROQ_API_KEY to .env and run with --provider live for a real reply.'

export function createCannedDemoModel(reply = DEFAULT_REPLY): TextModelPort {
  return {
    kind: 'canned',
    label: CANNED_DEMO_LABEL,
    complete(): AsyncIterable<TextModelChunk> {
      return chunksOf(reply)
    },
  }
}

async function* chunksOf(text: string): AsyncIterable<TextModelChunk> {
  const tokens = text.match(/\S+\s*/g) ?? [text]
  for (const [index, token] of tokens.entries()) {
    yield { text: token, done: index === tokens.length - 1 }
  }
}

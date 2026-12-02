import type {
  TextModelChunk,
  TextModelCompleteOptions,
  TextModelPort,
  TextModelRequest,
} from '@rp/session-core'
import {
  defaultTimingClock,
  streamOpenAiCompatible,
  type OpenAiGenerationOptions,
  type TextRequestTiming,
} from './openai-compatible.js'

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1'
export const GROQ_PERSONA_MODEL = 'openai/gpt-oss-20b'
export const GROQ_TEXT_MODEL_LABEL = `groq/${GROQ_PERSONA_MODEL}`

export const GROQ_GENERATION_PARAMETERS: OpenAiGenerationOptions = {
  temperature: 0.6,
  topP: 0.95,
  maxCompletionTokens: 512,
  reasoningEffort: 'low',
  includeReasoning: false,
}

export type GroqRequestTiming = TextRequestTiming

export interface GroqTextModelOptions {
  readonly apiKey: string
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly onTiming?: (timing: GroqRequestTiming) => void
  readonly now?: () => number
  readonly generation?: OpenAiGenerationOptions
}

export class GroqTextModelError extends Error {
  readonly status: number | undefined

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'GroqTextModelError'
    this.status = options.status
  }
}

export function createGroqTextModel(options: GroqTextModelOptions): TextModelPort {
  if (options.apiKey.trim() === '') {
    throw new GroqTextModelError('GROQ_API_KEY is empty; the live provider cannot start')
  }

  const baseUrl = options.baseUrl ?? GROQ_BASE_URL
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? defaultTimingClock()

  return {
    kind: 'live',
    label: GROQ_TEXT_MODEL_LABEL,
    complete(
      request: TextModelRequest,
      completeOptions?: TextModelCompleteOptions,
    ): AsyncIterable<TextModelChunk> {
      return streamOpenAiCompatible({
        apiKey: options.apiKey,
        baseUrl,
        model: GROQ_PERSONA_MODEL,
        request,
        signal: completeOptions?.signal,
        fetchImpl,
        onTiming: options.onTiming,
        now,
        providerName: 'Groq',
        generation: options.generation ?? GROQ_GENERATION_PARAMETERS,
        createError: (message, errorOptions) => new GroqTextModelError(message, errorOptions),
      })
    },
  }
}

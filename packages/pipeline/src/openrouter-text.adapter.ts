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

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
export const OPENROUTER_PROBE_MODEL = 'google/gemma-4-31b-it'

export const OPENROUTER_GENERATION_PARAMETERS: OpenAiGenerationOptions = {
  temperature: 0.6,
  topP: 0.95,
  maxCompletionTokens: 2048,
}

export type OpenRouterRequestTiming = TextRequestTiming

export interface OpenRouterTextModelOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly onTiming?: (timing: OpenRouterRequestTiming) => void
  readonly now?: () => number
  readonly appName?: string
  readonly generation?: OpenAiGenerationOptions
}

export class OpenRouterTextModelError extends Error {
  readonly status: number | undefined

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'OpenRouterTextModelError'
    this.status = options.status
  }
}

export function openRouterModelLabel(model: string): string {
  return `openrouter/${model}`
}

export function createOpenRouterTextModel(options: OpenRouterTextModelOptions): TextModelPort {
  if (options.apiKey.trim() === '') {
    throw new OpenRouterTextModelError('OPENROUTER_API_KEY is empty; the adapter cannot start')
  }
  if (options.model.trim() === '') {
    throw new OpenRouterTextModelError('an OpenRouter model id is required')
  }

  const baseUrl = options.baseUrl ?? OPENROUTER_BASE_URL
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? defaultTimingClock()
  const label = openRouterModelLabel(options.model)

  return {
    kind: 'live',
    label,
    complete(
      request: TextModelRequest,
      completeOptions?: TextModelCompleteOptions,
    ): AsyncIterable<TextModelChunk> {
      return streamOpenAiCompatible({
        apiKey: options.apiKey,
        baseUrl,
        model: options.model,
        request,
        signal: completeOptions?.signal,
        fetchImpl,
        onTiming: options.onTiming,
        now,
        providerName: 'OpenRouter',
        headers: { 'X-Title': options.appName ?? 'role-playing' },
        generation: options.generation ?? OPENROUTER_GENERATION_PARAMETERS,
        createError: (message, errorOptions) => new OpenRouterTextModelError(message, errorOptions),
      })
    },
  }
}

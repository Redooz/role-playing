import { createHmac } from 'node:crypto'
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

export const LIVEKIT_INFERENCE_DEFAULT_BASE_URL = 'https://agent-gateway.livekit.cloud/v1'
export const LIVEKIT_GEMMA_MODEL = 'google/gemma-4-31b-it'

export const LIVEKIT_GENERATION_PARAMETERS: OpenAiGenerationOptions = {
  temperature: 0.6,
  topP: 0.95,
  maxCompletionTokens: 1024,
}

export const LIVEKIT_TOKEN_TTL_SECONDS = 600

export type LiveKitInferenceRequestTiming = TextRequestTiming

export interface LiveKitInferenceTextModelOptions {
  readonly apiKey: string
  readonly apiSecret: string
  readonly model: string
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly onTiming?: (timing: LiveKitInferenceRequestTiming) => void
  readonly now?: () => number
  readonly nowSeconds?: () => number
  readonly tokenTtlSeconds?: number
  readonly generation?: OpenAiGenerationOptions
}

export class LiveKitInferenceTextModelError extends Error {
  readonly status: number | undefined

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'LiveKitInferenceTextModelError'
    this.status = options.status
  }
}

export function liveKitModelLabel(model: string): string {
  return `livekit/${model}`
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export function createLiveKitInferenceAccessToken(options: {
  readonly apiKey: string
  readonly apiSecret: string
  readonly ttlSeconds?: number
  readonly nowSeconds?: () => number
}): string {
  if (options.apiKey.trim() === '' || options.apiSecret.trim() === '') {
    throw new LiveKitInferenceTextModelError(
      'LIVEKIT_API_KEY and LIVEKIT_API_SECRET are required; the adapter cannot start',
    )
  }

  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000))
  const ttlSeconds = options.ttlSeconds ?? LIVEKIT_TOKEN_TTL_SECONDS
  const header = base64UrlJson({ alg: 'HS256', typ: 'JWT' })
  const payload = base64UrlJson({
    inference: { perform: true },
    iss: options.apiKey,
    sub: 'agent',
    nbf: 0,
    exp: nowSeconds() + ttlSeconds,
  })
  const unsigned = `${header}.${payload}`
  const signature = createHmac('sha256', options.apiSecret).update(unsigned).digest('base64url')
  return `${unsigned}.${signature}`
}

export function createLiveKitInferenceTextModel(
  options: LiveKitInferenceTextModelOptions,
): TextModelPort {
  if (options.apiKey.trim() === '') {
    throw new LiveKitInferenceTextModelError('LIVEKIT_API_KEY is empty; the adapter cannot start')
  }
  if (options.apiSecret.trim() === '') {
    throw new LiveKitInferenceTextModelError(
      'LIVEKIT_API_SECRET is empty; the adapter cannot start',
    )
  }
  if (options.model.trim() === '') {
    throw new LiveKitInferenceTextModelError('a LiveKit Inference model id is required')
  }

  const baseUrl = options.baseUrl ?? LIVEKIT_INFERENCE_DEFAULT_BASE_URL
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? defaultTimingClock()
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000))
  const tokenTtlSeconds = options.tokenTtlSeconds ?? LIVEKIT_TOKEN_TTL_SECONDS
  const label = liveKitModelLabel(options.model)

  return {
    kind: 'live',
    label,
    complete(
      request: TextModelRequest,
      completeOptions?: TextModelCompleteOptions,
    ): AsyncIterable<TextModelChunk> {
      const accessToken = createLiveKitInferenceAccessToken({
        apiKey: options.apiKey,
        apiSecret: options.apiSecret,
        ttlSeconds: tokenTtlSeconds,
        nowSeconds,
      })

      return streamOpenAiCompatible({
        apiKey: accessToken,
        baseUrl,
        model: options.model,
        request,
        signal: completeOptions?.signal,
        fetchImpl,
        onTiming: options.onTiming,
        now,
        providerName: 'LiveKit Inference',
        generation: options.generation ?? LIVEKIT_GENERATION_PARAMETERS,
        createError: (message, errorOptions) =>
          new LiveKitInferenceTextModelError(message, errorOptions),
      })
    },
  }
}

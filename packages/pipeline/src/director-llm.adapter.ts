import {
  DIRECTOR_DECISION_JSON_SCHEMA,
  buildDirectorPrompt,
  parseDirectorDecision,
  type DirectorDecision,
  type DirectorInput,
  type DirectorPort,
} from '@rp/director'
import {
  LIVEKIT_INFERENCE_DEFAULT_BASE_URL,
  LIVEKIT_GEMMA_MODEL,
  createLiveKitInferenceAccessToken,
  liveKitModelLabel,
} from './livekit-inference.adapter.js'

/**
 * LiveKit Inference Director adapter (V1 D3).
 *
 * Non-streaming, strict JSON, temperature 0 and a bounded deadline. It reuses
 * the project's LiveKit credentials and minting code, so V1 adds no vendor.
 * The adapter owns transport only; prompt and validation stay in
 * `@rp/director`.
 */

export const DIRECTOR_MAX_COMPLETION_TOKENS = 96
export const DIRECTOR_DEFAULT_DEADLINE_MS = 2_000

export type DirectorResponseFormat = 'json_schema' | 'json_object'

export interface DirectorLlmTelemetry {
  readonly latencyMs: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly modelId: string
}

export interface DirectorLlmAdapterOptions {
  readonly apiKey: string
  readonly apiSecret: string
  /** LiveKit Inference model id. Defaults to the product Gemma model. */
  readonly model?: string
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  /** Hard deadline for one decision. Defaults to 2,000 ms. */
  readonly deadlineMs?: number
  /** Override the guided-decoding mode; tests and a rejected schema probe. */
  readonly responseFormat?: DirectorResponseFormat
  readonly onTiming?: (telemetry: DirectorLlmTelemetry) => void
  readonly now?: () => number
  readonly nowSeconds?: () => number
  readonly tokenTtlSeconds?: number
}

export type DirectorLlmFailure = 'timeout' | 'provider_error'

export class DirectorLlmError extends Error {
  readonly kind: DirectorLlmFailure
  readonly status: number | undefined

  constructor(
    kind: DirectorLlmFailure,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'DirectorLlmError'
    this.kind = kind
    this.status = options.status
  }
}

interface ChatCompletionBody {
  readonly choices?: readonly {
    readonly message?: { readonly content?: unknown }
  }[]
  readonly usage?: {
    readonly prompt_tokens?: number
    readonly completion_tokens?: number
  }
}

export function createLiveKitDirector(options: DirectorLlmAdapterOptions): DirectorPort {
  if (options.apiKey.trim() === '') {
    throw new DirectorLlmError(
      'provider_error',
      'LIVEKIT_API_KEY is empty; the Director cannot start',
    )
  }
  if (options.apiSecret.trim() === '') {
    throw new DirectorLlmError(
      'provider_error',
      'LIVEKIT_API_SECRET is empty; the Director cannot start',
    )
  }

  const model = options.model ?? LIVEKIT_GEMMA_MODEL
  const baseUrl = options.baseUrl ?? LIVEKIT_INFERENCE_DEFAULT_BASE_URL
  const fetchImpl = options.fetchImpl ?? fetch
  const deadlineMs = options.deadlineMs ?? DIRECTOR_DEFAULT_DEADLINE_MS
  const responseFormat = options.responseFormat ?? 'json_schema'
  const now = options.now ?? (() => Date.now())
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000))
  const modelId = liveKitModelLabel(model)

  return {
    modelId,
    async decide(input: DirectorInput, decideOptions): Promise<DirectorDecision> {
      const startedAt = now()
      const accessToken = createLiveKitInferenceAccessToken({
        apiKey: options.apiKey,
        apiSecret: options.apiSecret,
        ttlSeconds: options.tokenTtlSeconds,
        nowSeconds,
      })
      const timeoutSignal = AbortSignal.timeout(deadlineMs)
      const signal = AbortSignal.any([decideOptions.signal, timeoutSignal])

      let response: Response
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: buildDirectorPrompt(input) }],
            temperature: 0,
            max_completion_tokens: DIRECTOR_MAX_COMPLETION_TOKENS,
            stream: false,
            reasoning_effort: 'none',
            response_format:
              responseFormat === 'json_schema'
                ? {
                    type: 'json_schema',
                    json_schema: {
                      name: 'director_decision',
                      strict: true,
                      schema: DIRECTOR_DECISION_JSON_SCHEMA,
                    },
                  }
                : { type: 'json_object' },
          }),
          signal,
        })
      } catch (error) {
        if (timeoutSignal.aborted) {
          throw new DirectorLlmError('timeout', `Director call exceeded ${deadlineMs} ms`, {
            cause: error,
          })
        }
        throw new DirectorLlmError('provider_error', 'Director call failed', { cause: error })
      }

      if (!response.ok) {
        throw new DirectorLlmError('provider_error', `Director returned HTTP ${response.status}`, {
          status: response.status,
        })
      }

      let body: ChatCompletionBody
      try {
        body = (await response.json()) as ChatCompletionBody
      } catch (error) {
        if (timeoutSignal.aborted) {
          throw new DirectorLlmError('timeout', `Director call exceeded ${deadlineMs} ms`, {
            cause: error,
          })
        }
        throw new DirectorLlmError('provider_error', 'Director response was not JSON', {
          cause: error,
        })
      }

      const content = body.choices?.[0]?.message?.content
      if (typeof content !== 'string') {
        throw new DirectorLlmError('provider_error', 'Director response had no text content')
      }

      const decision = parseDirectorDecision(content, {
        eligiblePersonas: input.eligiblePersonas,
        phases: input.phases,
        currentPhase: input.currentPhase,
      })

      options.onTiming?.({
        latencyMs: now() - startedAt,
        ...(body.usage?.prompt_tokens === undefined
          ? {}
          : { inputTokens: body.usage.prompt_tokens }),
        ...(body.usage?.completion_tokens === undefined
          ? {}
          : { outputTokens: body.usage.completion_tokens }),
        modelId,
      })

      return decision
    },
  }
}

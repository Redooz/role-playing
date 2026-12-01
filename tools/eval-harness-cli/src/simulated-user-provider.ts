import type { ProviderFactory } from '@rp/eval-harness'
import {
  OPENROUTER_BASE_URL,
  createOpenRouterTextModel,
  type OpenRouterTextModelOptions,
} from '@rp/pipeline'
import type { TextModelPort } from '@rp/session-core'
import { createPacedProviderFactory, optionalLiveEnv, requireLiveEnv } from './live-provider.js'

/**
 * Dedicated per-trial provider factory for simulated learners (V1 D4).
 *
 * Uses OpenRouter with `reasoningEffort: 'none'` (explicitly disabling default
 * adaptive thinking on models like `anthropic/claude-haiku-5.5`, unlike
 * `include_reasoning: false` which only hides reasoning chunks) and a bounded
 * token cap, while deliberately omitting `temperature`, `topP` and `seed` so
 * models that reject sampling parameters run cleanly.
 */

export const SIMULATED_USER_MAX_TOKENS = 256

export interface SimulatedUserProviderOptions {
  readonly model: string
  readonly env: NodeJS.ProcessEnv
  readonly paceMs: number
  /** Override adapter construction in tests. */
  readonly createModel?: (options: OpenRouterTextModelOptions) => TextModelPort
  /** Override 429 backoff durations in tests. */
  readonly retryBackoffMs?: readonly number[]
}

export function createSimulatedUserProviderFactory(
  options: SimulatedUserProviderOptions,
): ProviderFactory {
  const apiKey = requireLiveEnv(options.env, 'OPENROUTER_API_KEY')
  const baseUrl = optionalLiveEnv(options.env, 'OPENROUTER_BASE_URL') ?? OPENROUTER_BASE_URL
  const modelId = options.model

  return createPacedProviderFactory({
    label: `openrouter/${modelId}`,
    paceMs: options.paceMs,
    createModel: () => {
      const adapterOptions: OpenRouterTextModelOptions = {
        apiKey,
        model: modelId,
        baseUrl,
        appName: 'role-playing-eval-sim-user',
        generation: {
          maxCompletionTokens: SIMULATED_USER_MAX_TOKENS,
          reasoningEffort: 'none',
        },
      }
      return options.createModel === undefined
        ? createOpenRouterTextModel(adapterOptions)
        : options.createModel(adapterOptions)
    },
    ...(options.retryBackoffMs === undefined ? {} : { retryBackoffMs: options.retryBackoffMs }),
  })
}

import type { ProviderFactory } from '@rp/eval-harness'
import {
  OPENROUTER_BASE_URL,
  createOpenRouterTextModel,
  type OpenRouterTextModelOptions,
} from '@rp/pipeline'
import type { TextModelPort } from '@rp/session-core'
import { createPacedProviderFactory, optionalLiveEnv, requireLiveEnv } from './live-provider.js'

export const SIMULATED_USER_MAX_TOKENS = 256

export interface SimulatedUserProviderOptions {
  readonly model: string
  readonly env: NodeJS.ProcessEnv
  readonly paceMs: number
  readonly createModel?: (options: OpenRouterTextModelOptions) => TextModelPort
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

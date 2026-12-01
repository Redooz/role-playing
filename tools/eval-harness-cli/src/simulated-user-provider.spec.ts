import { describe, expect, it } from 'vitest'
import { HarnessConfigError } from '@rp/eval-harness'
import { OPENROUTER_BASE_URL, type OpenRouterTextModelOptions } from '@rp/pipeline'
import type { TextModelChunk, TextModelPort } from '@rp/session-core'
import {
  SIMULATED_USER_MAX_TOKENS,
  createSimulatedUserProviderFactory,
} from './simulated-user-provider.js'

describe('createSimulatedUserProviderFactory', () => {
  it('requires OPENROUTER_API_KEY and trims credentials cleanly', () => {
    expect(() =>
      createSimulatedUserProviderFactory({
        model: 'anthropic/claude-haiku-5.5',
        env: {},
        paceMs: 0,
      }),
    ).toThrow(HarnessConfigError)
  })

  it('passes only maxCompletionTokens and reasoningEffort:"none" (never includeReasoning, temperature, or topP)', async () => {
    const seenOptions: OpenRouterTextModelOptions[] = []
    let disposed = 0

    const factory = createSimulatedUserProviderFactory({
      model: 'anthropic/claude-haiku-5.5',
      env: { OPENROUTER_API_KEY: '  or-key  ' },
      paceMs: 0,
      createModel: (opts): TextModelPort => {
        seenOptions.push(opts)
        return {
          kind: 'live',
          label: `openrouter/${opts.model}`,
          async *complete(): AsyncIterable<TextModelChunk> {
            yield { text: 'Sounds good.', done: true }
          },
          dispose() {
            disposed += 1
          },
        }
      },
    })

    const provider = factory()
    expect(provider.kind).toBe('live')
    expect(provider.label).toBe('openrouter/anthropic/claude-haiku-5.5')
    expect(seenOptions).toStrictEqual([
      {
        apiKey: 'or-key',
        model: 'anthropic/claude-haiku-5.5',
        baseUrl: OPENROUTER_BASE_URL,
        appName: 'role-playing-eval-sim-user',
        generation: {
          maxCompletionTokens: SIMULATED_USER_MAX_TOKENS,
          reasoningEffort: 'none',
        },
      },
    ])
    expect(seenOptions[0]?.generation).not.toHaveProperty('includeReasoning')
    expect(seenOptions[0]?.generation).not.toHaveProperty('temperature')
    expect(seenOptions[0]?.generation).not.toHaveProperty('topP')

    const chunks: string[] = []
    for await (const chunk of provider.complete({
      provider: 'simulated-user',
      model: 'anthropic/claude-haiku-5.5',
      messages: [{ role: 'user', content: 'Hi' }],
    })) {
      chunks.push(chunk.text)
    }
    expect(chunks.join('')).toBe('Sounds good.')
    await provider.dispose?.()
    expect(disposed).toBe(1)
  })
})

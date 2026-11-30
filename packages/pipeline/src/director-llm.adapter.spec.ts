import { DirectorParseError, type DirectorInput } from '@rp/director'
import { describe, expect, it } from 'vitest'
import { DirectorLlmError, createLiveKitDirector } from './director-llm.adapter.js'

const input: DirectorInput = {
  scenarioBrief: 'A manager checks a report due Friday. The learner is a junior analyst.',
  currentPhase: 'opening_pushback',
  exitSignal: 'The learner names the missing figures.',
  personas: [
    {
      id: 'manager',
      displayName: 'Katherine Brooks',
      role: 'Engineering manager',
      stance: 'Protect the deadline without hiding the risk.',
    },
  ],
  eligiblePersonas: ['manager'],
  phases: ['opening_pushback', 'negotiation', 'wrap_up'],
  recentTurns: [{ role: 'user', text: 'I need more time.' }],
  turnNumber: 1,
  maxTurns: 8,
}

const decision = {
  speaker: 'manager',
  nextPhase: 'negotiation',
  cue: 'push_back',
  closure: 'none',
  cueNote: 'That date is still vague.',
}

function createAdapter(
  fetchImpl: typeof fetch,
  overrides: Partial<Parameters<typeof createLiveKitDirector>[0]> = {},
) {
  return createLiveKitDirector({
    apiKey: 'lk-key',
    apiSecret: 'lk-secret',
    fetchImpl,
    now: () => 1_000,
    nowSeconds: () => 1_000,
    ...overrides,
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('LiveKit Director adapter', () => {
  it('sends a strict, non-streaming JSON request and returns the parsed decision', async () => {
    let captured: { url: string; init: RequestInit } | undefined
    const adapter = createAdapter(async (url, init) => {
      captured = { url: String(url), init: init ?? {} }
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(decision) } }] })
    })

    await expect(adapter.decide(input, { signal: new AbortController().signal })).resolves.toEqual(
      decision,
    )

    expect(captured?.url).toBe('https://agent-gateway.livekit.cloud/v1/chat/completions')
    const body = JSON.parse(String(captured?.init.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      model: 'google/gemma-4-31b-it',
      temperature: 0,
      max_completion_tokens: 96,
      stream: false,
      reasoning_effort: 'none',
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'director_decision', strict: true },
      },
    })
    const headers = captured?.init.headers as Record<string, string>
    expect(headers.authorization).toMatch(/^Bearer .+/u)
    expect(adapter.modelId).toBe('livekit/google/gemma-4-31b-it')
  })

  it('supports the json_object fallback mode', async () => {
    let body: Record<string, unknown> = {}
    const adapter = createAdapter(
      async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>
        return jsonResponse({ choices: [{ message: { content: JSON.stringify(decision) } }] })
      },
      { responseFormat: 'json_object' },
    )
    await adapter.decide(input, { signal: new AbortController().signal })
    expect(body['response_format']).toEqual({ type: 'json_object' })
  })

  it('reports usage telemetry without leaking a secret', async () => {
    const timings: unknown[] = []
    const adapter = createAdapter(
      async () =>
        jsonResponse({
          choices: [{ message: { content: JSON.stringify(decision) } }],
          usage: { prompt_tokens: 120, completion_tokens: 18 },
        }),
      { onTiming: (timing) => timings.push(timing) },
    )
    await adapter.decide(input, { signal: new AbortController().signal })
    expect(timings[0]).toEqual({
      latencyMs: 0,
      inputTokens: 120,
      outputTokens: 18,
      modelId: 'livekit/google/gemma-4-31b-it',
    })
  })

  it('maps a non-2xx response to provider_error with the status', async () => {
    const adapter = createAdapter(async () => new Response('nope', { status: 429 }))
    await expect(
      adapter.decide(input, { signal: new AbortController().signal }),
    ).rejects.toMatchObject({ name: 'DirectorLlmError', kind: 'provider_error', status: 429 })
  })

  it('maps a non-JSON body and a missing content to provider_error', async () => {
    const badJson = createAdapter(async () => new Response('not json', { status: 200 }))
    await expect(
      badJson.decide(input, { signal: new AbortController().signal }),
    ).rejects.toBeInstanceOf(DirectorLlmError)

    const noContent = createAdapter(async () => jsonResponse({ choices: [{}] }))
    await expect(
      noContent.decide(input, { signal: new AbortController().signal }),
    ).rejects.toMatchObject({ kind: 'provider_error' })
  })

  it('aborts a slow call as a timeout', async () => {
    const adapter = createAdapter(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
      { deadlineMs: 5 },
    )
    await expect(
      adapter.decide(input, { signal: new AbortController().signal }),
    ).rejects.toMatchObject({ kind: 'timeout' })
  })

  it('surfaces an invalid decision as DirectorParseError', async () => {
    const adapter = createAdapter(async () =>
      jsonResponse({
        choices: [{ message: { content: JSON.stringify({ ...decision, speaker: 'client' }) } }],
      }),
    )
    await expect(
      adapter.decide(input, { signal: new AbortController().signal }),
    ).rejects.toBeInstanceOf(DirectorParseError)
  })

  it('rejects empty credentials at construction', () => {
    expect(() => createLiveKitDirector({ apiKey: ' ', apiSecret: 'x' })).toThrow(DirectorLlmError)
    expect(() => createLiveKitDirector({ apiKey: 'x', apiSecret: '' })).toThrow(DirectorLlmError)
  })
})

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
  it('sends a strict, non-streaming JSON POST request and returns the parsed decision', async () => {
    let captured: { url: string; init: RequestInit } | undefined
    const adapter = createAdapter(async (url, init) => {
      captured = { url: String(url), init: init ?? {} }
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(decision) } }] })
    })

    await expect(adapter.decide(input, { signal: new AbortController().signal })).resolves.toEqual(
      decision,
    )

    expect(captured?.url).toBe('https://agent-gateway.livekit.cloud/v1/chat/completions')
    expect(captured?.init.method).toBe('POST')
    const headers = captured?.init.headers as Record<string, string>
    expect(headers['content-type']).toBe('application/json')
    expect(headers.authorization).toMatch(/^Bearer .+/u)
    const payloadB64 = headers.authorization!.replace(/^Bearer /u, '').split('.')[1]
    const claims = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8')) as {
      nbf?: number
      exp?: number
    }
    expect(claims.nbf).toBe(0)
    expect(claims.exp).toBe(1_600)

    const body = JSON.parse(String(captured?.init.body)) as {
      messages: { role: string; content: string }[]
      [key: string]: unknown
    }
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
    expect(body.messages).toHaveLength(1)
    expect(body.messages[0]?.role).toBe('system')
    expect(body.messages[0]?.content).toContain('SCENARIO')
    expect(adapter.modelId).toBe('livekit/google/gemma-4-31b-it')
  })

  it('supports the json_object fallback mode and default clocks', async () => {
    let body: Record<string, unknown> = {}
    let authHeader = ''
    const timings: { latencyMs: number }[] = []
    const adapter = createLiveKitDirector({
      apiKey: 'lk-key',
      apiSecret: 'lk-secret',
      responseFormat: 'json_object',
      onTiming: (timing) => timings.push(timing),
      fetchImpl: async (_url, init) => {
        authHeader = (init?.headers as Record<string, string>).authorization ?? ''
        body = JSON.parse(String(init?.body)) as Record<string, unknown>
        return jsonResponse({ choices: [{ message: { content: JSON.stringify(decision) } }] })
      },
    })

    await adapter.decide(input, { signal: new AbortController().signal })

    expect(body['response_format']).toEqual({ type: 'json_object' })
    expect(timings).toHaveLength(1)
    expect(timings[0]!.latencyMs).toBeGreaterThanOrEqual(0)
    expect(timings[0]!.latencyMs).toBeLessThan(10_000)

    const payloadB64 = authHeader.replace(/^Bearer /u, '').split('.')[1]
    const claims = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8')) as {
      nbf?: number
      exp?: number
    }
    expect(typeof claims.nbf).toBe('number')
    expect(typeof claims.exp).toBe('number')
    expect(claims.exp!).toBeLessThan(10_000_000_000)
  })

  it('reports latency and partial or absent usage telemetry accurately', async () => {
    const samples = [
      { usage: { prompt_tokens: 120, completion_tokens: 18 } },
      { usage: { prompt_tokens: 55 } },
      { usage: { completion_tokens: 9 } },
      {},
    ]
    const timings: unknown[] = []
    let ticks = 0
    const adapter = createAdapter(
      async () =>
        jsonResponse({
          choices: [{ message: { content: JSON.stringify(decision) } }],
          ...samples.shift(),
        }),
      {
        now: () => {
          ticks += 1
          return ticks % 2 === 1 ? 1_000 : 1_250
        },
        onTiming: (timing) => timings.push(timing),
      },
    )

    for (let index = 0; index < 4; index += 1) {
      await adapter.decide(input, { signal: new AbortController().signal })
    }

    expect(timings[0]).toEqual({
      latencyMs: 250,
      inputTokens: 120,
      outputTokens: 18,
      modelId: 'livekit/google/gemma-4-31b-it',
    })
    expect(timings[1]).toEqual({
      latencyMs: 250,
      inputTokens: 55,
      modelId: 'livekit/google/gemma-4-31b-it',
    })
    expect(timings[2]).toEqual({
      latencyMs: 250,
      outputTokens: 9,
      modelId: 'livekit/google/gemma-4-31b-it',
    })
    expect(timings[3]).toEqual({
      latencyMs: 250,
      modelId: 'livekit/google/gemma-4-31b-it',
    })
  })

  it('maps a non-2xx response to provider_error with exact message and no cause', async () => {
    const adapter = createAdapter(async () => new Response('nope', { status: 429 }))
    try {
      await adapter.decide(input, { signal: new AbortController().signal })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(DirectorLlmError)
      const llmError = error as DirectorLlmError
      expect(llmError.name).toBe('DirectorLlmError')
      expect(llmError.kind).toBe('provider_error')
      expect(llmError.status).toBe(429)
      expect(llmError.message).toBe('Director returned HTTP 429')
      expect('cause' in llmError).toBe(false)
    }
  })

  it('maps a network error to provider_error with the underlying cause', async () => {
    const rootCause = new Error('ECONNRESET')
    const adapter = createAdapter(async () => {
      throw rootCause
    })
    try {
      await adapter.decide(input, { signal: new AbortController().signal })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(DirectorLlmError)
      const llmError = error as DirectorLlmError
      expect(llmError.kind).toBe('provider_error')
      expect(llmError.message).toBe('Director call failed')
      expect(llmError.cause).toBe(rootCause)
    }
  })

  it('maps non-JSON and missing-content bodies to provider_error', async () => {
    const badJson = createAdapter(async () => new Response('not json', { status: 200 }))
    try {
      await badJson.decide(input, { signal: new AbortController().signal })
      expect.unreachable()
    } catch (error) {
      const llmError = error as DirectorLlmError
      expect(llmError.kind).toBe('provider_error')
      expect(llmError.message).toBe('Director response was not JSON')
      expect(llmError.cause).toBeDefined()
    }

    for (const payload of [
      {},
      { choices: [] },
      { choices: [{}] },
      { choices: [{ message: { content: 42 } }] },
    ]) {
      const missing = createAdapter(async () => jsonResponse(payload))
      try {
        await missing.decide(input, { signal: new AbortController().signal })
        expect.unreachable()
      } catch (error) {
        const llmError = error as DirectorLlmError
        expect(llmError.kind).toBe('provider_error')
        expect(llmError.message).toBe('Director response had no text content')
      }
    }
  })

  it('aborts a slow fetch or body read as a timeout with cause', async () => {
    const slowFetch = createAdapter(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
      { deadlineMs: 5 },
    )
    try {
      await slowFetch.decide(input, { signal: new AbortController().signal })
      expect.unreachable()
    } catch (error) {
      const llmError = error as DirectorLlmError
      expect(llmError.kind).toBe('timeout')
      expect(llmError.message).toBe('Director call exceeded 5 ms')
      expect(llmError.cause).toBeDefined()
    }

    const slowBody = createAdapter(
      (_url, init) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () =>
                reject(new DOMException('body aborted', 'AbortError')),
              )
            }),
        } as unknown as Response),
      { deadlineMs: 5 },
    )
    try {
      await slowBody.decide(input, { signal: new AbortController().signal })
      expect.unreachable()
    } catch (error) {
      const llmError = error as DirectorLlmError
      expect(llmError.kind).toBe('timeout')
      expect(llmError.message).toBe('Director call exceeded 5 ms')
      expect(llmError.cause).toBeDefined()
    }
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

  it('rejects empty or blank credentials at construction with clear messages', () => {
    for (const bad of ['', '   ']) {
      expect(() => createLiveKitDirector({ apiKey: bad, apiSecret: 'x' })).toThrow(
        new DirectorLlmError(
          'provider_error',
          'LIVEKIT_API_KEY is empty; the Director cannot start',
        ),
      )
      expect(() => createLiveKitDirector({ apiKey: 'x', apiSecret: bad })).toThrow(
        new DirectorLlmError(
          'provider_error',
          'LIVEKIT_API_SECRET is empty; the Director cannot start',
        ),
      )
    }
  })
})

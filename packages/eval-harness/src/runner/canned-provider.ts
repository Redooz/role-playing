import { hashValue } from '@rp/shared'
import { z } from 'zod'

export const completionMessageSchema = z.strictObject({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string(),
})

export type CompletionMessage = z.infer<typeof completionMessageSchema>

export const completionRequestSchema = z.strictObject({
  provider: z.string().min(1),
  model: z.string().min(1),
  messages: z.array(completionMessageSchema),
  metadata: z.record(z.string(), z.string()).optional(),
})

export type CompletionRequest = z.infer<typeof completionRequestSchema>

export interface CompletionChunk {
  readonly text: string
  readonly done: boolean
}

export interface CompletionProvider {
  readonly kind: 'canned' | 'live'
  readonly label: string
  complete(
    request: CompletionRequest,
    options?: { readonly signal?: AbortSignal },
  ): AsyncIterable<CompletionChunk>
  dispose?(): void | Promise<void>
}

export interface CannedEntry {
  readonly request: CompletionRequest
  readonly chunks: readonly string[]
}

export function cannedRequestHash(request: CompletionRequest): string {
  return hashValue(request)
}

export class CannedProviderMissError extends Error {
  readonly payloadHash: string
  readonly provider: string
  readonly model: string

  constructor(request: CompletionRequest, payloadHash: string) {
    super(
      `no canned response for payload hash ${payloadHash} (provider "${request.provider}", model "${request.model}"); refusing to fall back`,
    )
    this.name = 'CannedProviderMissError'
    this.payloadHash = payloadHash
    this.provider = request.provider
    this.model = request.model
  }
}

export class CannedProviderConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CannedProviderConfigError'
  }
}

export class ProviderUnavailableError extends Error {
  readonly providerLabel: string

  constructor(message: string, providerLabel: string) {
    super(message)
    this.name = 'ProviderUnavailableError'
    this.providerLabel = providerLabel
  }
}

export function createCannedProvider(
  entries: readonly CannedEntry[],
  label = 'canned-replay',
): CompletionProvider {
  const byHash = new Map<string, CannedEntry>()

  for (const [index, entry] of entries.entries()) {
    const parsed = completionRequestSchema.safeParse(entry.request)
    if (!parsed.success) {
      throw new CannedProviderConfigError(
        `canned entry ${index} has an invalid request: ${parsed.error.issues
          .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
          .join('; ')}`,
      )
    }

    if (entry.chunks.length === 0) {
      throw new CannedProviderConfigError(`canned entry ${index} has no response chunks`)
    }

    const hash = cannedRequestHash(parsed.data)
    if (byHash.has(hash)) {
      throw new CannedProviderConfigError(
        `canned entry ${index} duplicates payload hash ${hash}; each request payload must be unique`,
      )
    }

    byHash.set(hash, { request: parsed.data, chunks: [...entry.chunks] })
  }

  return {
    kind: 'canned',
    label,
    complete(request, options) {
      const hash = cannedRequestHash(request)
      const entry = byHash.get(hash)
      if (entry === undefined) throw new CannedProviderMissError(request, hash)
      return replayChunks(entry.chunks, options?.signal)
    },
  }
}

export function createLiveProvider(label: string): CompletionProvider {
  return {
    kind: 'live',
    label,
    complete() {
      throw new ProviderUnavailableError(
        `live provider "${label}" is not wired at M0; no network call was made`,
        label,
      )
    },
  }
}

async function* replayChunks(
  chunks: readonly string[],
  signal?: AbortSignal,
): AsyncIterable<CompletionChunk> {
  for (const [index, text] of chunks.entries()) {
    if (signal?.aborted === true) throw new ReplayAbortedError()
    yield { text, done: index === chunks.length - 1 }
  }
}

export class ReplayAbortedError extends Error {
  constructor() {
    super('canned replay was aborted')
    this.name = 'ReplayAbortedError'
  }
}

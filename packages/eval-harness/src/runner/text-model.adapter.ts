import type {
  TextModelChunk,
  TextModelCompleteOptions,
  TextModelPort,
  TextModelRequest,
} from '@rp/session-core'
import type { CompletionMessage, CompletionProvider, CompletionRequest } from './canned-provider.js'

export interface CompletionProviderTextModelOptions {
  readonly provider: CompletionProvider
  readonly providerName?: string
  readonly model?: string
  readonly metadata?: Readonly<Record<string, string>>
}

const DEFAULT_PROVIDER_NAME = 'persona'
const DEFAULT_MODEL = 'canned/persona-v1'

export function createCompletionProviderTextModel(
  options: CompletionProviderTextModelOptions,
): TextModelPort {
  const { provider } = options
  const providerName = options.providerName ?? DEFAULT_PROVIDER_NAME
  const model = options.model ?? DEFAULT_MODEL

  return {
    kind: provider.kind,
    label: provider.label,
    complete(
      request: TextModelRequest,
      completeOptions?: TextModelCompleteOptions,
    ): AsyncIterable<TextModelChunk> {
      const metadata = mergeMetadata(options.metadata, request.metadata)
      const completionRequest: CompletionRequest = {
        provider: providerName,
        model,
        messages: request.messages.map((message): CompletionMessage => ({
          role: message.role,
          content: message.content,
        })),
        ...(metadata === undefined ? {} : { metadata }),
      }

      return stopOnAbort(provider.complete(completionRequest, completeOptions), completeOptions)
    },
    dispose() {
      return provider.dispose?.()
    },
  }
}

function mergeMetadata(
  base: Readonly<Record<string, string>> | undefined,
  overlay: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined {
  if (base === undefined && overlay === undefined) return undefined
  return { ...base, ...overlay }
}

async function* stopOnAbort(
  chunks: AsyncIterable<{ readonly text: string; readonly done: boolean }>,
  options: TextModelCompleteOptions | undefined,
): AsyncIterable<TextModelChunk> {
  const signal = options?.signal

  for await (const chunk of chunks) {
    if (signal?.aborted === true) return
    yield chunk
  }
}

import { SpeechTextFilter, type SpeechTextStats } from '@rp/shared'
import type {
  TextModelChunk,
  TextModelCompleteOptions,
  TextModelPort,
  TextModelRequest,
} from '@rp/session-core'

export interface PlainTextModelOptions {
  readonly onStats?: (stats: SpeechTextStats) => void
}

type GenerationTextModel = TextModelPort & {
  readonly generation?: Readonly<Record<string, unknown>>
}

export function createPlainTextModel(
  inner: TextModelPort,
  options: PlainTextModelOptions = {},
): TextModelPort {
  return {
    kind: inner.kind,
    label: inner.label,
    complete(
      request: TextModelRequest,
      completeOptions?: TextModelCompleteOptions,
    ): AsyncIterable<TextModelChunk> {
      return filterStream(inner, request, completeOptions, options)
    },
    dispose() {
      return inner.dispose?.()
    },
  }
}

export function createPersonaTextModel(
  inner: TextModelPort,
  options: PlainTextModelOptions = {},
): TextModelPort {
  return createPlainTextModel(inner, options)
}

async function* filterStream(
  inner: TextModelPort,
  request: TextModelRequest,
  completeOptions: TextModelCompleteOptions | undefined,
  options: PlainTextModelOptions,
): AsyncIterable<TextModelChunk> {
  const filter = new SpeechTextFilter()

  for await (const chunk of inner.complete(request, completeOptions)) {
    if (chunk.text.length > 0) {
      const text = filter.push(chunk.text)
      if (text.length > 0) yield { text, done: false }
    }

    if (chunk.done) {
      const tail = filter.flush()
      if (tail.length > 0) yield { text: tail, done: false }
      options.onStats?.(filter.stats())
      yield {
        text: '',
        done: true,
        ...(chunk.usage === undefined ? {} : { usage: chunk.usage }),
      }
      return
    }
  }

  options.onStats?.(filter.stats())
}

export function personaModelGeneration(model: TextModelPort): Readonly<Record<string, unknown>> {
  return (model as GenerationTextModel).generation ?? {}
}

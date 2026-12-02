import type { SessionLanguage, TextModelUsage } from './events.js'

export const textModelRoleSchema = ['system', 'user', 'assistant'] as const

export type TextModelRole = (typeof textModelRoleSchema)[number]

export interface TextModelMessage {
  readonly role: TextModelRole
  readonly content: string
}

export interface TextModelChunk {
  readonly text: string
  readonly done: boolean
  readonly usage?: TextModelUsage
}

export interface TextModelRequest {
  readonly messages: readonly TextModelMessage[]
  readonly metadata?: Readonly<Record<string, string>>
  readonly requestId?: string
}

export interface TextModelCompleteOptions {
  readonly signal?: AbortSignal
}

export interface TextModelPort {
  readonly kind: 'canned' | 'live'
  readonly label: string
  complete(
    request: TextModelRequest,
    options?: TextModelCompleteOptions,
  ): AsyncIterable<TextModelChunk>
  dispose?(): void | Promise<void>
}

export type TextModelLanguage = SessionLanguage

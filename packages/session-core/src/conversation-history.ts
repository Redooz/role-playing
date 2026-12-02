import type { ConversationMessage } from './arbiter-port.js'
import { SessionDriverError } from './errors.js'

export class ConversationHistory {
  readonly #messages: ConversationMessage[] = []
  readonly #maxMessages: number
  #greetingCommitted = false

  constructor(maxMessages: number) {
    if (!Number.isInteger(maxMessages) || maxMessages < 1) {
      throw new SessionDriverError('maxHistoryMessages must be a positive integer')
    }
    this.#maxMessages = maxMessages
  }

  get messages(): readonly ConversationMessage[] {
    return this.#messages
  }

  get length(): number {
    return this.#messages.length
  }

  append(message: ConversationMessage): void {
    this.#messages.push(message)
    const overflow = this.#messages.length - this.#maxMessages
    if (overflow <= 0) return

    const protectedCount = this.#greetingCommitted ? 1 : 0
    this.#messages.splice(protectedCount, overflow)

    while (this.#messages[protectedCount]?.role === 'assistant') {
      this.#messages.splice(protectedCount, 1)
    }
  }

  markGreetingCommitted(): void {
    this.#greetingCommitted = true
  }
}

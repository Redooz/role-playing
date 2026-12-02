export interface OpenedTurn<T> {
  readonly turn: Promise<T>
}

export class TurnLifecycle {
  #gate: Promise<void> = Promise.resolve()
  #current: { readonly abort: AbortController; readonly done: Promise<unknown> } | undefined

  get done(): Promise<unknown> | undefined {
    return this.#current?.done
  }

  cancel(): void {
    this.#current?.abort.abort()
  }

  async started(): Promise<void> {
    await this.#gate
  }

  async open<T>(create: (signal: AbortSignal) => Promise<OpenedTurn<T>>): Promise<OpenedTurn<T>> {
    const gate = this.#gate
    let release: () => void = () => undefined
    const created = new Promise<void>((resolve) => {
      release = resolve
    })
    this.#gate = gate.then(() => created)
    await gate

    try {
      const abort = new AbortController()
      const { turn } = await create(abort.signal)
      const tracked = turn.finally(() => {
        if (this.#current?.abort === abort) this.#current = undefined
      })
      this.#current = { abort, done: tracked }
      return { turn: tracked }
    } finally {
      release()
    }
  }
}

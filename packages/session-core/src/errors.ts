export class SessionDriverError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionDriverError'
  }
}

export class SessionClosedError extends SessionDriverError {
  constructor() {
    super('the session is closed; send() is no longer accepted')
    this.name = 'SessionClosedError'
  }
}

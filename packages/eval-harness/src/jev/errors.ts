export type JevErrorCode = 'jev_config' | 'jev_unavailable' | 'jev_invalid_response'

export class JevError extends Error {
  readonly code: JevErrorCode

  constructor(code: JevErrorCode, message: string, options: { cause?: unknown } = {}) {
    super(message, { cause: options.cause })
    this.name = 'JevError'
    this.code = code
  }
}

export class JevConfigError extends JevError {
  readonly details: readonly string[]

  constructor(message: string, options: { details?: readonly string[]; cause?: unknown } = {}) {
    super('jev_config', message, { cause: options.cause })
    this.name = 'JevConfigError'
    this.details = options.details ?? []
  }
}

export type JevUnavailableReason = 'network' | 'http' | 'timeout'

export class JevUnavailableError extends JevError {
  readonly reason: JevUnavailableReason
  readonly status: number | undefined

  constructor(
    message: string,
    options: { reason: JevUnavailableReason; status?: number; cause?: unknown },
  ) {
    super('jev_unavailable', message, { cause: options.cause })
    this.name = 'JevUnavailableError'
    this.reason = options.reason
    this.status = options.status
  }
}

export class JevInvalidResponseError extends JevError {
  readonly details: readonly string[]

  constructor(message: string, options: { details?: readonly string[]; cause?: unknown } = {}) {
    super('jev_invalid_response', message, { cause: options.cause })
    this.name = 'JevInvalidResponseError'
    this.details = options.details ?? []
  }
}

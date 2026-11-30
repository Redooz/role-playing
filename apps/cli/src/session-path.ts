import { isAbsolute, relative, resolve } from 'node:path'

/**
 * Session-log path safety for the text CLI (V1 D3 split).
 *
 * A session id becomes a file name, so only path-safe characters are allowed.
 * The default `randomUUID()` passes; an override that does not is rejected with
 * exit code 2 before any file is touched.
 */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function isValidSessionId(value: string): boolean {
  return SESSION_ID_PATTERN.test(value)
}

/** Reject a resolved path that is the base directory or escapes it. */
export function assertPathInside(baseDir: string, path: string): void {
  const base = resolve(baseDir)
  const target = resolve(path)
  const relativePath = relative(base, target)
  if (relativePath === '' || relativePath.startsWith('..') || isAbsolute(relativePath)) {
    throw new Error(`refusing to write a session log outside "${base}"`)
  }
}

/**
 * Resolve the log file for a session id and reject any path that escapes the
 * log directory. The id pattern already makes traversal impossible; this is a
 * defence-in-depth check for the exported helper.
 */
export function resolveSessionLogPath(logDir: string, sessionId: string): string {
  if (!isValidSessionId(sessionId)) {
    throw new Error(`invalid session id "${sessionId}"`)
  }

  const base = resolve(logDir)
  const path = resolve(base, `${sessionId}.jsonl`)
  assertPathInside(base, path)
  return path
}

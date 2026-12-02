import { isAbsolute, relative, resolve } from 'node:path'

export const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function isValidSessionId(value: string): boolean {
  return SESSION_ID_PATTERN.test(value)
}

export function assertPathInside(baseDir: string, path: string): void {
  const base = resolve(baseDir)
  const target = resolve(path)
  const relativePath = relative(base, target)
  if (relativePath === '' || relativePath.startsWith('..') || isAbsolute(relativePath)) {
    throw new Error(`refusing to write a session log outside "${base}"`)
  }
}

export function resolveSessionLogPath(logDir: string, sessionId: string): string {
  if (!isValidSessionId(sessionId)) {
    throw new Error(`invalid session id "${sessionId}"`)
  }

  const base = resolve(logDir)
  const path = resolve(base, `${sessionId}.jsonl`)
  assertPathInside(base, path)
  return path
}

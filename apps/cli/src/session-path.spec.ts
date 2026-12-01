import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  SESSION_ID_PATTERN,
  assertPathInside,
  isValidSessionId,
  resolveSessionLogPath,
} from './session-path.js'

const LOG_DIR = resolve('/tmp/role-playing-logs')

describe('session id validation', () => {
  it('accepts the UUID default and other path-safe ids', () => {
    expect(SESSION_ID_PATTERN.source).toContain('A-Za-z0-9')
    expect(isValidSessionId('1e5b5f6e-9b3a-4f9c-8c1f-5b6d6f6a0f00')).toBe(true)
    expect(isValidSessionId('session_1')).toBe(true)
    expect(isValidSessionId('ABC123')).toBe(true)
  })

  it.each(['', '../escape', 'a/b', 'a\\b', 'has space', '.hidden', '-leading-dash'])(
    'rejects the path-unsafe id %j',
    (value) => {
      expect(isValidSessionId(value)).toBe(false)
    },
  )

  it('resolves a valid id inside the log directory', () => {
    expect(resolveSessionLogPath(LOG_DIR, 'session-1')).toBe(resolve(LOG_DIR, 'session-1.jsonl'))
  })

  it('refuses to resolve a path outside the log directory', () => {
    expect(() => resolveSessionLogPath(LOG_DIR, '../authorized_keys')).toThrow(/invalid session id/)
    expect(() => resolveSessionLogPath(LOG_DIR, 'a/b')).toThrow(/invalid session id/)
  })

  it('checks the resolved path against the log directory', () => {
    expect(() => assertPathInside(LOG_DIR, resolve(LOG_DIR, 'session-1.jsonl'))).not.toThrow()
    expect(() => assertPathInside(LOG_DIR, resolve(LOG_DIR))).toThrow(
      `refusing to write a session log outside "${LOG_DIR}"`,
    )
    expect(() => assertPathInside(LOG_DIR, resolve(LOG_DIR, '..', 'elsewhere.jsonl'))).toThrow(
      `refusing to write a session log outside "${LOG_DIR}"`,
    )
  })
})

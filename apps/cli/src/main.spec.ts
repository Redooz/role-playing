import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { main } from './main.js'

describe('main session id argument', () => {
  it('rejects a traversal attempt with exit code 2 before writing anything', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      await expect(main(['--session-id', '../../.ssh/authorized_keys'])).resolves.toBe(2)
      expect(err).toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })

  it('rejects a slash in the session id with exit code 2', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      await expect(main(['--session-id', 'nested/session'])).resolves.toBe(2)
    } finally {
      err.mockRestore()
    }
  })

  it('escapes a rejected session id instead of echoing terminal controls', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      await expect(main(['--session-id', '\u001b[31mevil'])).resolves.toBe(2)
      const output = err.mock.calls.map((call) => String(call[0])).join('')
      expect(output).toContain('\\u001b')
      expect(output).not.toContain('\u001b')
    } finally {
      err.mockRestore()
    }
  })

  it('rejects an empty task id with exit code 2', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      await expect(main(['--task', ''])).resolves.toBe(2)
      expect(err).toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })

  it.each([
    ['--locale', 'en-UK'],
    ['--lang', 'en', '--locale', 'en-AU'],
    ['--locale', 'fr-CA', '--lang', 'en'],
    ['--persona', 'unknown'],
    ['--scenario', 'unknown'],
    ['--prompt-date', 'today'],
  ])('rejects invalid M2 selection %j with exit code 2', async (...args) => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      await expect(main(args)).resolves.toBe(2)
      expect(err).toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })

  it.each([
    [['--persona', 'manager', '--personas', 'manager,peer'], 'either --persona or --personas'],
    [['--personas', 'manager'], 'exactly two'],
    [['--personas', 'manager,peer,client'], 'exactly two'],
    [['--personas', 'manager,manager'], 'must not repeat'],
    [
      ['--personas', 'manager,peer', '--scenario', 'request-deadline-extension'],
      'does not include persona',
    ],
  ])('rejects invalid multi-persona selection %j with exit code 2', async (args, message) => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      await expect(main(args)).resolves.toBe(2)
      expect(err.mock.calls.map((call) => String(call[0])).join('')).toContain(message)
    } finally {
      err.mockRestore()
    }
  })

  it('requires an explicit persona for live mode', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      await expect(
        main(['--provider', 'live', '--scenario', 'request-deadline-extension']),
      ).resolves.toBe(2)
      expect(err.mock.calls.map((call) => String(call[0])).join('')).toContain('--persona')
    } finally {
      err.mockRestore()
    }
  })

  it('requires LiveKit credentials for live mode', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const savedKey = process.env['LIVEKIT_API_KEY']
    const savedSecret = process.env['LIVEKIT_API_SECRET']
    delete process.env['LIVEKIT_API_KEY']
    delete process.env['LIVEKIT_API_SECRET']

    try {
      await expect(
        main([
          '--provider',
          'live',
          '--persona',
          'manager',
          '--scenario',
          'request-deadline-extension',
        ]),
      ).resolves.toBe(2)
      expect(err.mock.calls.map((call) => String(call[0])).join('')).toContain('LIVEKIT_API_KEY')
    } finally {
      if (savedKey === undefined) delete process.env['LIVEKIT_API_KEY']
      else process.env['LIVEKIT_API_KEY'] = savedKey
      if (savedSecret === undefined) delete process.env['LIVEKIT_API_SECRET']
      else process.env['LIVEKIT_API_SECRET'] = savedSecret
      err.mockRestore()
    }
  })

  it('reports an existing session log instead of throwing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rp-main-'))
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      await writeFile(join(dir, 'session-1.jsonl'), 'existing\n', 'utf8')
      await expect(main(['--session-id', 'session-1', '--log-dir', dir])).resolves.toBe(2)
      expect(err).toHaveBeenCalled()
    } finally {
      err.mockRestore()
      await rm(dir, { recursive: true, force: true })
    }
  })
})

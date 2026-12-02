import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as parser from '@typescript-eslint/parser'
import { Linter } from 'eslint'
import { afterEach, describe, expect, it } from 'vitest'
import { clearRatchetCache, noCommentsPlugin } from './eslint-no-comments.mjs'
import { countJsdocWithParser, ratchetDown } from './update-comment-ratchet.mjs'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'no-comments-'))
  tempDirs.push(dir)
  return dir
}

function lintSnippet(
  code: string,
  options: {
    filename?: string
    ratchet?: Record<string, number>
    ratchetPath?: string
    rootDir?: string
  } = {},
) {
  const linter = new Linter({ cwd: options.rootDir ?? '/repo', configType: 'flat' })
  return linter.verify(
    code,
    [
      {
        files: ['**/*.ts', '**/*.mjs', '**/*.js'],
        languageOptions: {
          parser,
        },
        plugins: {
          'no-comments': noCommentsPlugin,
        },
        rules: {
          'no-comments/no-comments': [
            'error',
            {
              ...(options.ratchet === undefined ? {} : { ratchet: options.ratchet }),
              ...(options.ratchetPath === undefined ? {} : { ratchetPath: options.ratchetPath }),
              ...(options.rootDir === undefined ? {} : { rootDir: options.rootDir }),
            },
          ],
        },
      },
    ],
    options.filename ?? 'packages/demo/src/index.ts',
  )
}

afterEach(() => {
  clearRatchetCache()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})

describe('no-comments/no-comments', () => {
  it('bans inline and block comments even when a file has a JSDoc ratchet', () => {
    const messages = lintSnippet(
      'const a = 1 // inline\n/* block */\n/** kept */\nexport const b = a\n',
      {
        rootDir: '/repo',
        filename: '/repo/packages/demo/src/index.ts',
        ratchet: { 'packages/demo/src/index.ts': 1 },
      },
    )

    expect(messages).toHaveLength(2)
    expect(messages.every((m) => m.messageId === 'bannedComment')).toBe(true)
  })

  it('bans JSDoc comments in files missing from the ratchet', () => {
    const messages = lintSnippet('/** doc */\nexport const a = 1\n', {
      rootDir: '/repo',
      filename: '/repo/packages/demo/src/new-file.ts',
      ratchet: {},
    })

    expect(messages).toHaveLength(1)
    expect(messages[0]?.messageId).toBe('exceededRatchet')
  })

  it('allows JSDoc comments up to the ratchet cap and rejects additions past it', () => {
    const ok = lintSnippet('/** one */\nexport const a = 1\n/** two */\nexport const b = 2\n', {
      rootDir: '/repo',
      filename: '/repo/packages/demo/src/index.ts',
      ratchet: { 'packages/demo/src/index.ts': 2 },
    })
    expect(ok).toHaveLength(0)

    const excess = lintSnippet(
      '/** one */\nexport const a = 1\n/** two */\nexport const b = 2\n/** three */\nexport const c = 3\n',
      {
        rootDir: '/repo',
        filename: '/repo/packages/demo/src/index.ts',
        ratchet: { 'packages/demo/src/index.ts': 2 },
      },
    )
    expect(excess).toHaveLength(1)
    expect(excess[0]?.messageId).toBe('exceededRatchet')
    expect(excess[0]?.line).toBe(5)
  })

  it('ignores shebang lines and loads ratchet files from disk', () => {
    const dir = makeTempDir()
    writeFileSync(join(dir, 'ratchet.json'), JSON.stringify({ 'scripts/run.mjs': 1 }), 'utf8')

    const messages = lintSnippet('#!/usr/bin/env node\n/** ok */\nexport const x = 1\n', {
      rootDir: dir,
      filename: join(dir, 'scripts', 'run.mjs'),
      ratchetPath: 'ratchet.json',
    })

    expect(messages).toHaveLength(0)
  })

  it('does not treat empty block comments /**/ as JSDoc', () => {
    const messages = lintSnippet('/**/\nexport const a = 1\n', {
      rootDir: '/repo',
      filename: '/repo/packages/demo/src/index.ts',
      ratchet: { 'packages/demo/src/index.ts': 1 },
    })

    expect(messages).toHaveLength(1)
    expect(messages[0]?.messageId).toBe('bannedComment')
  })
})

describe('ratchetDown', () => {
  it('lowers caps, drops zeroed files, and flags regressions', () => {
    const observed = new Map([
      ['a.ts', 1],
      ['c.ts', 2],
    ])
    const { next, regressions } = ratchetDown({ 'a.ts': 3, 'b.ts': 2, 'c.ts': 1 }, observed)

    expect(next).toEqual({ 'a.ts': 1 })
    expect(regressions).toEqual([{ file: 'c.ts', previousCap: 1, currentCount: 2 }])
    expect(countJsdocWithParser('/** a */\nconst x = 1\n// b\n')).toBe(1)
  })
})

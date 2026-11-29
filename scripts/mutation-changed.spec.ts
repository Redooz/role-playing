import { describe, expect, it } from 'vitest'
import { changedFiles, compareFileFloors, inMutationScope } from './mutation-changed.mjs'

describe('changedFiles', () => {
  it('merges tracked changes and untracked files, unique and sorted', () => {
    const calls: string[][] = []
    const fakeGit = (args: string[]): string[] => {
      calls.push(args)
      return args[0] === 'diff' ? ['b.ts', 'a.ts'] : ['c.ts', 'a.ts']
    }

    expect(changedFiles('main', fakeGit)).toEqual(['a.ts', 'b.ts', 'c.ts'])
    expect(calls).toEqual([
      ['diff', '--name-only', '--diff-filter=ACMR', 'main'],
      ['ls-files', '--others', '--exclude-standard'],
    ])
  })
})

describe('inMutationScope', () => {
  const patterns = [
    'packages/*/src/**/*.ts',
    '!packages/*/src/**/*.spec.ts',
    '!packages/*/src/**/*.fixtures.ts',
    'apps/cli/src/**/*.ts',
    'tools/*/src/**/*.ts',
    '!tools/routing-bench/src/compare.ts',
  ]

  it('keeps production source files and excludes specs, fixtures and entrypoints', () => {
    expect(
      inMutationScope(
        [
          'packages/session-core/src/events.ts',
          'packages/session-core/src/events.spec.ts',
          'packages/session-core/src/events.fixtures.ts',
          'apps/cli/src/main.ts',
          'tools/routing-bench/src/index.ts',
          'tools/routing-bench/src/compare.ts',
          'docs/notes.ts',
          'README.md',
        ],
        patterns,
      ),
    ).toEqual([
      'packages/session-core/src/events.ts',
      'apps/cli/src/main.ts',
      'tools/routing-bench/src/index.ts',
    ])
  })
})

describe('compareFileFloors', () => {
  const killed = (count: number) => Array.from({ length: count }, () => ({ status: 'Killed' }))
  const survived = (count: number) => Array.from({ length: count }, () => ({ status: 'Survived' }))

  it('reports regressions, missing floors, missing reports and non-regressions', () => {
    const files = [
      'packages/a/src/regressed.ts',
      'packages/a/src/held.ts',
      'packages/a/src/new.ts',
      'packages/a/src/missing.ts',
    ]
    const reportFiles = {
      'packages/a/src/regressed.ts': { mutants: [...killed(9), ...survived(1)] },
      'packages/a/src/held.ts': { mutants: killed(2) },
      'packages/a/src/new.ts': { mutants: killed(1) },
    }
    const baselineFiles = {
      'packages/a/src/regressed.ts': { total: 95, covered: 95 },
      'packages/a/src/held.ts': { total: 100, covered: 100 },
    }

    const result = compareFileFloors(files, reportFiles, baselineFiles)

    expect(result.failures).toHaveLength(1)
    expect(result.failures[0]).toContain('regressed.ts')
    expect(result.lines).toContain(
      '  packages/a/src/regressed.ts: 90.00% total / 90.00% covered (floor 95.00/95.00) REGRESSION',
    )
    expect(result.lines).toContain(
      '  packages/a/src/held.ts: 100.00% total / 100.00% covered (floor 100.00/100.00)',
    )
    expect(result.lines).toContain(
      '  packages/a/src/new.ts: 100.00% total / 100.00% covered (no recorded per-file floor)',
    )
    expect(result.lines).toContain('  packages/a/src/missing.ts: no mutants reported')
  })
})

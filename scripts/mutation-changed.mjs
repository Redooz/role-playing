#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { scoreMutants } from './mutation-floor.mjs'

/**
 * Mutation testing for one layer's changed files only.
 *
 * The full `npm run mutation` is the close-out/scheduled gate: it mutates the
 * whole behaviour-bearing tree and checks every package floor. Running it after
 * each small layer spends most of its time re-testing files nobody touched.
 * This script mutates only files changed against a base ref and compares each
 * changed file with its recorded per-file floor, so the loop stays proportional
 * to the diff.
 *
 * Usage: npm run mutation:changed -- [--base <ref>]
 */

const root = fileURLToPath(new URL('..', import.meta.url))

function gitLines(args) {
  const output = execFileSync('git', args, { encoding: 'utf8' })
  return output.split('\n').filter((line) => line !== '')
}

/** Changed tracked and untracked files against `base`, unique and sorted. */
export function changedFiles(base, git = gitLines) {
  return [
    ...new Set([
      ...git(['diff', '--name-only', '--diff-filter=ACMR', base]),
      ...git(['ls-files', '--others', '--exclude-standard']),
    ]),
  ].sort()
}

/** Files that Stryker's configured mutation patterns would actually mutate. */
export function inMutationScope(files, mutatePatterns) {
  const positives = mutatePatterns.filter((pattern) => !pattern.startsWith('!'))
  const negatives = mutatePatterns
    .filter((pattern) => pattern.startsWith('!'))
    .map((pattern) => pattern.slice(1))

  return files.filter((file) => {
    if (!file.endsWith('.ts') && !file.endsWith('.mjs')) return false
    if (/\.spec\.ts$|\.bench\.spec\.ts$|\.fixtures\.ts$/.test(file)) return false
    return (
      positives.some((pattern) => path.matchesGlob(file, pattern)) &&
      !negatives.some((pattern) => path.matchesGlob(file, pattern))
    )
  })
}

function formatScore(score) {
  if (score.total === null || score.covered === null) return 'n/a'
  return `${score.total.toFixed(2)}% total / ${score.covered.toFixed(2)}% covered`
}

/** Compare each changed file with its recorded per-file floor. */
export function compareFileFloors(files, reportFiles, baselineFiles) {
  const lines = []
  const failures = []

  for (const file of files) {
    const entry = reportFiles[file]
    if (entry === undefined || !Array.isArray(entry.mutants)) {
      lines.push(`  ${file}: no mutants reported`)
      continue
    }
    const score = scoreMutants(entry.mutants)
    const floor = baselineFiles?.[file]
    if (floor === undefined) {
      lines.push(`  ${file}: ${formatScore(score)} (no recorded per-file floor)`)
      continue
    }
    const regression =
      (score.total !== null && score.total < floor.total) ||
      (score.covered !== null && score.covered < floor.covered)
    lines.push(
      `  ${file}: ${formatScore(score)} (floor ${floor.total.toFixed(2)}/${floor.covered.toFixed(2)})` +
        (regression ? ' REGRESSION' : ''),
    )
    if (regression) {
      failures.push(
        `${file}: ${formatScore(score)} is below the recorded floor ${floor.total.toFixed(2)}/${floor.covered.toFixed(2)}`,
      )
    }
  }

  return { lines, failures }
}

function option(name, fallback) {
  const index = process.argv.indexOf(name)
  if (index === -1) return fallback
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${name} needs a value`)
  }
  return value
}

async function main() {
  process.chdir(root)
  const base = option('--base', 'main')
  const configPath = 'stryker.config.json'
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  const files = inMutationScope(changedFiles(base), config.mutate)

  if (files.length === 0) {
    console.log(`mutation:changed: no mutation-scope files changed against ${base}`)
    return 0
  }

  const tempConfig = 'stryker.changed.config.json'
  const reportPath = 'reports/mutation/changed.json'
  await writeFile(
    tempConfig,
    `${JSON.stringify(
      {
        ...config,
        mutate: files,
        reporters: ['clear-text', 'json'],
        thresholds: { ...config.thresholds, break: null },
        jsonReporter: { ...config.jsonReporter, fileName: reportPath },
      },
      null,
      2,
    )}\n`,
  )

  let strykerStatus
  try {
    const result = spawnSync('npx', ['stryker', 'run', tempConfig], { stdio: 'inherit' })
    strykerStatus = result.status ?? 1
  } finally {
    await rm(tempConfig, { force: true })
  }

  if (strykerStatus !== 0) {
    console.error(`mutation:changed: stryker exited ${strykerStatus}; no report was read`)
    return 1
  }

  let report
  try {
    report = JSON.parse(await readFile(reportPath, 'utf8'))
  } catch (error) {
    console.error(
      `mutation:changed: Stryker did not write ${reportPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
    return 1
  }

  const baseline = JSON.parse(await readFile('evals/baselines/m1-mutation.json', 'utf8'))
  const { lines, failures } = compareFileFloors(files, report.files ?? {}, baseline.files)

  console.log('\nmutation:changed per-file scores:')
  for (const line of lines) console.log(line)

  if (failures.length > 0) {
    console.error('\nmutation:changed failed:')
    for (const failure of failures) console.error(`- ${failure}`)
    return 1
  }
  console.log('\nmutation:changed passed')
  return 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}

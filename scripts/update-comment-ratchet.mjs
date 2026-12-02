import { readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import * as parser from '@typescript-eslint/parser'
import { ESLint } from 'eslint'
import { isJsdocComment } from './eslint-no-comments.mjs'

export function countJsdocWithParser(code) {
  const ast = parser.parse(code, { loc: true, range: true, comment: true })
  return ast.comments.filter((comment) => isJsdocComment(comment)).length
}

export async function collectJsdocCounts(rootDir) {
  const eslint = new ESLint({ cwd: rootDir })
  const results = await eslint.lintFiles(['.'])
  const counts = new Map()
  for (const result of results) {
    const rel = relative(rootDir, result.filePath).replaceAll('\\', '/')
    const text = result.source ?? readFileSync(result.filePath, 'utf8')
    const count = countJsdocWithParser(text)
    if (count > 0) counts.set(rel, count)
  }
  return counts
}

export function ratchetDown(existing, observed, options = {}) {
  const init = options.init === true
  const next = {}
  const regressions = []
  const allFiles = new Set([...Object.keys(existing), ...observed.keys()])
  const sortedFiles = [...allFiles].sort()

  for (const file of sortedFiles) {
    const currentCount = observed.get(file) ?? 0
    if (currentCount === 0) continue
    if (init) {
      next[file] = currentCount
      continue
    }
    const previousCap = Object.hasOwn(existing, file) ? existing[file] : 0
    if (currentCount > previousCap) {
      regressions.push({ file, previousCap, currentCount })
      continue
    }
    next[file] = Math.min(previousCap, currentCount)
  }

  return { next, regressions }
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const init = args.has('--init')
  const check = args.has('--check')
  const rootDir = resolve(import.meta.dirname, '..')
  const ratchetPath = resolve(import.meta.dirname, 'comment-ratchet.json')

  const existing = init ? {} : JSON.parse(readFileSync(ratchetPath, 'utf8'))
  const observed = await collectJsdocCounts(rootDir)
  const { next, regressions } = ratchetDown(existing, observed, { init })

  if (regressions.length > 0) {
    for (const item of regressions) {
      process.stderr.write(
        `ratchet regression in ${item.file}: ${item.currentCount} > ${item.previousCap}\n`,
      )
    }
    process.exitCode = 1
    return
  }

  const serialized = `${JSON.stringify(next, null, 2)}\n`
  if (check) {
    const currentRaw = readFileSync(ratchetPath, 'utf8')
    if (currentRaw !== serialized) {
      process.stderr.write(
        'comment-ratchet.json is out of date; run node scripts/update-comment-ratchet.mjs\n',
      )
      process.exitCode = 1
    }
    return
  }

  writeFileSync(ratchetPath, serialized, 'utf8')
  const totalFiles = Object.keys(next).length
  const totalJsdoc = Object.values(next).reduce((sum, count) => sum + count, 0)
  process.stdout.write(
    `comment-ratchet.json updated: ${totalFiles} files, ${totalJsdoc} JSDoc comments\n`,
  )
}

if (import.meta.main) {
  await main()
}

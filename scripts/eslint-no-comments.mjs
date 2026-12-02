import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const ratchetCache = new Map()

function loadRatchet(ratchetPath) {
  let cached = ratchetCache.get(ratchetPath)
  if (cached !== undefined) return cached
  const parsed = JSON.parse(readFileSync(ratchetPath, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid comment ratchet file: ${ratchetPath}`)
  }
  cached = parsed
  ratchetCache.set(ratchetPath, cached)
  return cached
}

export function clearRatchetCache() {
  ratchetCache.clear()
}

export function isJsdocComment(comment) {
  return comment.type === 'Block' && comment.value.startsWith('*')
}

export function normalizeRepoPath(rootDir, filename) {
  return relative(rootDir, filename).replaceAll('\\', '/')
}

export const noCommentsRule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Ban code comments with a per-file JSDoc ratchet baseline',
    },
    schema: [
      {
        type: 'object',
        properties: {
          ratchetPath: { type: 'string' },
          rootDir: { type: 'string' },
          ratchet: {
            type: 'object',
            additionalProperties: { type: 'integer', minimum: 0 },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      bannedComment:
        'Comments are banned. Delete tautologies/stale notes, file an issue for excuses, or move decision records to docs/adr/ and Notion.',
      exceededRatchet:
        'JSDoc comment count ({{actual}}) exceeds ratchet cap ({{cap}}) for {{file}}. Remove comments or lower the cap via scripts/update-comment-ratchet.mjs.',
    },
  },
  create(context) {
    const option = context.options[0] ?? {}
    const rootDir = option.rootDir ?? context.cwd
    const ratchet =
      option.ratchet ??
      (option.ratchetPath === undefined ? {} : loadRatchet(resolve(rootDir, option.ratchetPath)))
    const relPath = normalizeRepoPath(rootDir, context.filename)
    const cap = Object.hasOwn(ratchet, relPath) ? ratchet[relPath] : 0

    return {
      Program() {
        const comments = context.sourceCode
          .getAllComments()
          .filter((comment) => comment.type === 'Line' || comment.type === 'Block')

        const jsdocComments = []
        for (const comment of comments) {
          if (isJsdocComment(comment)) {
            jsdocComments.push(comment)
          } else {
            context.report({
              loc: comment.loc,
              messageId: 'bannedComment',
            })
          }
        }

        if (jsdocComments.length > cap) {
          for (const comment of jsdocComments.slice(cap)) {
            context.report({
              loc: comment.loc,
              messageId: 'exceededRatchet',
              data: {
                actual: String(jsdocComments.length),
                cap: String(cap),
                file: relPath,
              },
            })
          }
        }
      },
    }
  },
}

export const noCommentsPlugin = {
  rules: {
    'no-comments': noCommentsRule,
  },
}

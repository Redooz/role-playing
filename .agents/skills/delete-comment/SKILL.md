---
name: delete-comment
description: >
  Audit, classify, and eliminate remaining code comments under the repository comment
  ratchet. Use when invoked as `/delete-comment`, when burning down ratcheted JSDoc
  comments in `scripts/comment-ratchet.json`, or when a PR introduces comments blocked
  by `no-comments/no-comments`.
---

# Delete Comment Workflow

This repository bans all code comments across linted JS/TS files via the
`no-comments/no-comments` ESLint rule in `eslint.config.js`. Inline and block
comments (`//` and non-JSDoc `/* */`) are banned unconditionally (`cap = 0`);
legacy JSDoc comments (`/** ... */`) are ratcheted down per file via
`scripts/comment-ratchet.json`.

## 1. Pick a target slice

Inspect `scripts/comment-ratchet.json` to find files with remaining ratcheted
comments (or start from the file(s) you are editing):

```sh
node -e '
const r = JSON.parse(require("fs").readFileSync("scripts/comment-ratchet.json", "utf8"));
const entries = Object.entries(r).sort((a, b) => b[1] - a[1]);
console.log("Total files:", entries.length, "Total JSDoc:", entries.reduce((s, [, n]) => s + n, 0));
console.log(entries.slice(0, 20));
'
```

## 2. Classify every comment

Read each comment in context and assign exactly one category:

| Category | Definition | Required action |
| --- | --- | --- |
| **Tautology** | Repeats what is already visible from types, names, or control flow | Delete the comment |
| **Stale** | References outdated milestones, old schemas, draft notes, or deleted code | Delete the comment |
| **Excuse** | Justifies a hack, silent `catch`, unsafe cast, or timestamp/type workaround | Delete the comment and file a GitHub issue (`gh issue create`) to fix the hacky implementation |
| **Decision Record** | Documents a non-obvious architectural, privacy, concurrency, or domain invariant | Delete the comment and record the decision in `docs/adr/` and Notion (`ntn pages create` / `ntn pages edit` under **Architecture Decision Records**, `42a83d25-7ddf-81df-9491-d4f6dcb32547`) |

Never leave a comment in code. If deleting a comment inside a `for`/`for await`
drain loop would create an empty block flagged by `no-empty`, put `continue` in
the loop body.

## 3. Update ADRs and file issues

- **Excuses:** File an issue with `gh issue create --title "..." --body "..."`
  pointing to the exact file, symbol, and hack that needs a proper fix.
- **Decision Records:** Append to an existing domain ADR in `docs/adr/` (or
  create the next numbered `docs/adr/NNN-<topic>.md` file) and sync the same
  markdown to Notion under parent page `42a83d25-7ddf-81df-9491-d4f6dcb32547`.
  (`docs/` is git-ignored per `AGENTS.md`; Notion is the shared source of truth.)

## 4. Lower the ratchet (never raise it)

After deleting comments from the target files, update `scripts/comment-ratchet.json`:

```sh
node scripts/update-comment-ratchet.mjs
```

`update-comment-ratchet.mjs` lowers caps for cleaned files, removes files that
reach `0`, and fails if any file's count exceeds its previous cap.

## 5. Verify

Run the full verification gate:

```sh
npm run format
npm run lint
node scripts/update-comment-ratchet.mjs --check
npm run typecheck
npm run test:unit
```

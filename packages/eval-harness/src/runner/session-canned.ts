import type { PromptStyle } from '@rp/persona-kit'
import type { TaskEntry } from '../tasks/schema.js'
import type { CannedEntry } from './canned-provider.js'
import { chunkText } from './replay.js'
import { SessionTaskError, resolveSessionPrompt, type SessionPromptMode } from './session-prompt.js'

export const SESSION_PERSONA_PROVIDER = 'persona'
export const SESSION_PERSONA_MODEL = 'canned/persona-v1'

/**
 * Build canned regression entries for a session task.
 *
 * The requests mirror the driver exactly: greeting pack for the first turn,
 * full pack afterwards, then assistant/user history. A recording is keyed by
 * the full request hash, so a prompt or locale change invalidates it.
 */
export function buildSessionCannedEntries(
  task: TaskEntry,
  currentDate: string,
  style: PromptStyle = 'harmony',
  mode: SessionPromptMode = 'persona',
): CannedEntry[] {
  const session = task.session
  if (task.mode !== 'session' || session === undefined) return []
  if ((session.personaIds?.length ?? 1) > 1) {
    throw new SessionTaskError(
      `canned session replay does not support multi-persona task ${task.id}; use the live runner`,
    )
  }
  const replies = session.recordedPersonaTurns
  if (replies === undefined) {
    throw new SessionTaskError(
      `canned session replay for ${task.id} needs recordedPersonaTurns; refusing to fabricate persona output`,
    )
  }

  const scriptedUserTurns = session.scriptedUserTurns
  if (scriptedUserTurns === undefined) {
    throw new SessionTaskError(
      `canned session replay for ${task.id} does not support simulatedUser tasks`,
    )
  }

  const expected = scriptedUserTurns.length + 1
  if (replies.length !== expected) {
    throw new SessionTaskError(
      `task ${task.id} has ${replies.length} recorded persona replies, expected ${expected}`,
    )
  }

  const { prompt, locale } = resolveSessionPrompt(task, currentDate, mode, style)
  const metadata = { lang: task.lang, locale, taskId: task.id }
  const entries: CannedEntry[] = []

  entries.push({
    request: completionRequest(
      [{ role: 'system', content: prompt.greetingSystemPrompt }],
      metadata,
    ),
    chunks: chunkText(replies[0] as string),
  })

  let history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: prompt.sessionSystemPrompt },
  ]

  for (const [index, turn] of scriptedUserTurns.entries()) {
    history = [
      ...history,
      { role: 'assistant', content: replies[index] as string },
      { role: 'user', content: turn },
    ]
    entries.push({
      request: completionRequest(history, metadata),
      chunks: chunkText(replies[index + 1] as string),
    })
  }

  return entries
}

function completionRequest(
  messages: ReadonlyArray<{
    readonly role: 'system' | 'user' | 'assistant'
    readonly content: string
  }>,
  metadata: Readonly<Record<string, string>>,
): CannedEntry['request'] {
  return {
    provider: SESSION_PERSONA_PROVIDER,
    model: SESSION_PERSONA_MODEL,
    messages: messages.map((message) => ({ role: message.role, content: message.content })),
    metadata,
  }
}

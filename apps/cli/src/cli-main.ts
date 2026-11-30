import { readFile } from 'node:fs/promises'
import {
  replaySessionLog,
  type SessionDriver,
  type SessionEvent,
  type SessionEventOf,
} from '@rp/session-core'

/**
 * Line REPL over the session driver (M1 D4).
 *
 * The CLI holds no session state. It maps lines to driver commands, prints
 * streamed text, and appends every event to the log. Input and output are
 * injected so tests never need a TTY.
 *
 * Only four lines are commands; every other line is a user utterance. That is
 * the declared contract, so a mistyped `/comand` reaches the persona rather
 * than being silently swallowed.
 */

export interface CliIo {
  /** Raw write, used for streamed text. */
  write(text: string): void
  /** Write one line. */
  out(line: string): void
  err(line: string): void
}

export interface CliLog {
  append(event: SessionEvent): Promise<void>
}

export interface CliProvider {
  readonly kind: 'canned' | 'live'
  /** Adapter label. Must never contain a secret. */
  readonly label: string
}

export interface CliPersona {
  readonly personaId: string
  readonly personaName: string
}

export interface CliSelection {
  readonly personaId: string
  readonly personaName: string
  readonly scenarioId: string
  readonly locale: string
  /** Two-line scenario brief printed once at startup. */
  readonly scenarioBrief?: {
    readonly setting: string
    readonly learnerRole: string
  }
  /** Present only in multi-persona mode; the first entry is the opening persona. */
  readonly personas?: readonly CliPersona[]
}

export interface RunCliOptions {
  readonly input: AsyncIterable<string>
  readonly io: CliIo
  readonly driver: SessionDriver
  readonly provider: CliProvider
  readonly log?: CliLog
  readonly logPath?: string
  readonly selection?: CliSelection
  /** Routing policy label for the header; absent in single-persona mode. */
  readonly routingLabel?: string
  /** Injected for tests; defaults to `node:fs/promises` readFile. */
  readonly readFile?: (path: string) => Promise<string>
}

const HELP_LINES = [
  'commands:',
  '  /interrupt      stop the reply in flight',
  '  /replay <file>  print a saved session log',
  '  /quit           close the session and exit',
  '  /help           show this help',
  '',
  'any other line is sent to the persona',
]

export async function runCli(options: RunCliOptions): Promise<void> {
  const { input, io, driver, provider } = options
  const readFileImpl = options.readFile ?? ((path: string) => readFile(path, 'utf8'))
  const personas = options.selection?.personas ?? []
  const multiPersona = personas.length > 1

  io.out(`provider: ${provider.kind} (${provider.label})`)
  io.out(`session: ${driver.sessionId}`)
  if (options.selection !== undefined) {
    if (multiPersona) {
      io.out(
        `personas: ${personas
          .map((persona) => `${persona.personaId} (${persona.personaName})`)
          .join(
            ', ',
          )}, scenario: ${options.selection.scenarioId}, locale: ${options.selection.locale}`,
      )
    } else {
      io.out(
        `persona: ${options.selection.personaName} (${options.selection.personaId}), scenario: ${options.selection.scenarioId}, locale: ${options.selection.locale}`,
      )
    }
  }
  if (multiPersona && options.routingLabel !== undefined) {
    io.out(`routing: ${options.routingLabel}`)
  }
  if (options.selection?.scenarioBrief !== undefined) {
    io.out(`setting: ${options.selection.scenarioBrief.setting}`)
    io.out(`your role: ${options.selection.scenarioBrief.learnerRole}`)
  }
  if (options.logPath !== undefined) io.out(`log: ${options.logPath}`)
  io.out('type /help for commands')

  let lineOpen = false
  let logFailed = false
  const grantPersonas = new Map<string, string>()

  const speakerPrefix = (grantId: string): string => {
    if (!multiPersona) return 'persona> '
    const personaId = grantPersonas.get(grantId)
    if (personaId === undefined) return '[unknown] '
    return `[${personaId}] `
  }

  const startPersona = (grantId: string): void => {
    if (lineOpen) return
    io.write(speakerPrefix(grantId))
    lineOpen = true
  }

  const render = (event: SessionEvent): void => {
    switch (event.type) {
      case 'user.utterance.committed':
        io.out(`you> ${event.payload.text}`)
        break
      case 'turn.granted':
        grantPersonas.set(event.payload.grant.grantId, event.payload.grant.personaId)
        break
      case 'persona.response.started':
        break
      case 'persona.response.chunk':
        startPersona(event.payload.grantId)
        io.write(event.payload.text)
        break
      case 'persona.response.committed':
        if (event.payload.text.length === 0) {
          io.out(`${speakerPrefix(event.payload.grantId)}[empty response]`)
          lineOpen = false
          break
        }
        io.write('\n')
        lineOpen = false
        break
      case 'persona.response.cancelled': {
        if (lineOpen) io.write('\n')
        lineOpen = false
        io.out(
          multiPersona
            ? `${speakerPrefix(event.payload.grantId)}${cancelledLabel(event)}`
            : cancelledLabel(event),
        )
        break
      }
      case 'session.completed':
        if (lineOpen) {
          io.write('\n')
          lineOpen = false
        }
        if (event.payload.reason === 'wrap_up') io.out('[session wrapped up]')
        break
      case 'turn.user_yielded':
        io.out(yieldLabel(event))
        break
      default:
        break
    }
  }

  const consumer = (async () => {
    for await (const event of driver.events) {
      if (options.log !== undefined) {
        try {
          await options.log.append(event)
        } catch (error) {
          if (!logFailed) {
            logFailed = true
            io.err(`log write failed: ${messageOf(error)}`)
          }
        }
      }
      render(event)
    }
  })()

  const pending = new Set<Promise<void>>()
  const iterator = input[Symbol.asyncIterator]()
  const completion = driver.completed
  let closed = false

  try {
    while (true) {
      const next = await (completion === undefined
        ? iterator.next()
        : Promise.race([
            iterator.next(),
            completion.then(() => ({ done: true as const, value: undefined })),
          ]))
      if (next.done === true) break
      const raw = next.value
      const line = raw.replace(/\r$/, '')
      if (line.trim() === '') continue

      if (line === '/quit') {
        closed = true
        await driver.close()
        break
      }

      if (line === '/help') {
        for (const helpLine of HELP_LINES) io.out(helpLine)
        continue
      }

      if (line === '/interrupt') {
        await driver.interrupt()
        continue
      }

      if (line === '/replay' || line.startsWith('/replay ')) {
        const path = line.slice('/replay'.length).trim()
        if (path === '') {
          io.err('usage: /replay <file>')
          continue
        }
        await driver.interrupt()
        try {
          await printReplay(path, io, readFileImpl)
        } catch (error) {
          io.err(`replay failed: ${messageOf(error)}`)
        }
        continue
      }

      const sending = driver.send(line).catch((error: unknown) => {
        io.err(`send failed: ${messageOf(error)}`)
      })
      pending.add(sending)
      void sending.finally(() => pending.delete(sending))
    }
  } finally {
    await iterator.return?.()
  }

  await Promise.all([...pending])
  if (!closed) await driver.close()
  await consumer
}

function cancelledLabel(event: SessionEventOf<'persona.response.cancelled'>): string {
  switch (event.payload.reason) {
    case 'provider_failure':
      return '[cancelled: provider failure]'
    case 'interrupted':
      return '[cancelled: interrupted]'
    case 'timeout':
      return '[cancelled: timeout]'
    case 'user_barge_in':
      return '[cancelled: user barge-in]'
    case 'revoked':
      return '[cancelled: grant revoked]'
  }
}

/** Quiet status line for a turn handed back to the learner. */
function yieldLabel(event: SessionEventOf<'turn.user_yielded'>): string {
  switch (event.payload.reason) {
    case 'all_declined':
      return '[no reply: all personas declined]'
    case 'policy_timeout':
      return event.payload.cause === 'error'
        ? '[turn incomplete: routing failed]'
        : '[turn incomplete: routing timed out]'
    case 'streak_cap':
      return '[turn yielded: turn limit reached]'
    case 'replacement_failed':
      return '[turn incomplete: replacement failed]'
  }
}

async function printReplay(
  path: string,
  io: CliIo,
  readFileImpl: (path: string) => Promise<string>,
): Promise<void> {
  const replayed = replaySessionLog(await readFileImpl(path))
  const multiPersona = (replayed.header.personaIds?.length ?? 0) > 1

  io.out(
    `session ${replayed.header.sessionId} (${replayed.header.startedAt}, provider ${replayed.header.provider}, lang ${replayed.header.lang})`,
  )

  // Chunks are the only evidence of a reply that crashed before a terminal
  // event; keep them per grant and print what survived at the end.
  const partials = new Map<string, string>()
  const grantPersonas = new Map<string, string>()
  const prefix = (grantId: string): string => {
    if (!multiPersona) return 'persona> '
    return `[${grantPersonas.get(grantId) ?? 'unknown'}] `
  }

  for (const event of replayed.events) {
    switch (event.type) {
      case 'user.utterance.committed':
        io.out(`you> ${event.payload.text}`)
        break
      case 'turn.granted':
        grantPersonas.set(event.payload.grant.grantId, event.payload.grant.personaId)
        break
      case 'persona.response.chunk':
        partials.set(
          event.payload.grantId,
          `${partials.get(event.payload.grantId) ?? ''}${event.payload.text}`,
        )
        break
      case 'persona.response.committed':
        partials.delete(event.payload.grantId)
        io.out(`${prefix(event.payload.grantId)}${event.payload.text}`)
        break
      case 'persona.response.cancelled': {
        partials.delete(event.payload.grantId)
        const partial = event.payload.partialText ?? ''
        io.out(
          `${prefix(event.payload.grantId)}${partial}${partial === '' ? '' : ' '}[cancelled: ${event.payload.reason}]`,
        )
        break
      }
      case 'turn.user_yielded':
        io.out(yieldLabel(event))
        break
      case 'session.completed':
        io.out(event.payload.reason === 'wrap_up' ? '[session wrapped up]' : 'session completed')
        break
      default:
        break
    }
  }

  if (replayed.truncated) {
    io.out(`[truncated: replay stopped after ${replayed.records.length} complete record(s)]`)
  }

  if (replayed.unterminated) {
    for (const [grantId, text] of partials) {
      if (text.length > 0) io.out(`${prefix(grantId)}${text} [unfinished]`)
    }
    io.out('[unterminated: the log has no session.completed record]')
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

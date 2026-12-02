import { canonicalJson } from '@rp/shared'
import { z } from 'zod'
import { clockModeSchema, sessionLanguageSchema, type SessionEvent } from './events.js'
import {
  eventFromTranscriptRecord,
  expectedContentClass,
  normalizedTranscriptJsonl,
  parseTranscriptRecord,
  TranscriptSchemaVersionError,
  type TranscriptRecord,
} from './transcript.js'
import {
  TRANSCRIPT_SCHEMA_VERSION,
  majorOfSchemaVersion,
  transcriptSchemaVersionSchema,
} from './version.js'

export class SessionLogFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionLogFormatError'
  }
}

export class SessionLogVersionError extends SessionLogFormatError {
  readonly version: string
  readonly currentVersion: string

  constructor(version: string, currentVersion: string) {
    super(
      `session log schema ${version} is not readable by this build (current ${currentVersion}); migrate it first`,
    )
    this.name = 'SessionLogVersionError'
    this.version = version
    this.currentVersion = currentVersion
  }
}

export const sessionLogHeaderSchema = z.strictObject({
  type: z.literal('session.header'),
  schemaVersion: transcriptSchemaVersionSchema,
  sessionId: z.string().min(1),
  startedAt: z.iso.datetime({ offset: true }),
  clockMode: clockModeSchema,
  lang: sessionLanguageSchema,
  provider: z.string().min(1),
  taskId: z.string().min(1).optional(),
  personaId: z.string().min(1).optional(),
  personaIds: z.array(z.string().min(1)).min(1).optional(),
  personaVersion: z.string().min(1).optional(),
  scenarioId: z.string().min(1).optional(),
  scenarioVersion: z.string().min(1).optional(),
  locale: z.string().min(1).optional(),
  promptVersion: z.string().min(1).optional(),
})

export type SessionLogHeader = z.infer<typeof sessionLogHeaderSchema>

export type SessionLogLine = SessionLogHeader | TranscriptRecord

export interface BuildSessionLogRecordOptions {
  readonly header: SessionLogHeader
  readonly event: SessionEvent
  readonly seq: number
  readonly tSim: number
  readonly tWall: number
}

export function buildSessionLogRecord(options: BuildSessionLogRecordOptions): TranscriptRecord {
  const { header, event, seq, tSim, tWall } = options
  return {
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    runId: header.sessionId,
    seq,
    tSim,
    tWall,
    kind: event.type,
    payload: event.payload,
    contentClass: expectedContentClass(event.type),
  }
}

export function sessionLogHeaderLine(header: SessionLogHeader): string {
  return canonicalJson(header)
}

export function sessionLogRecordLine(record: TranscriptRecord): string {
  return canonicalJson(record)
}

export interface ParsedSessionLog {
  readonly header: SessionLogHeader
  readonly records: readonly TranscriptRecord[]
  readonly truncated: boolean
  readonly unterminated: boolean
}

export interface ReplayedSession extends ParsedSessionLog {
  readonly events: readonly SessionEvent[]
  readonly jsonl: string
}

export function parseSessionLog(text: string): ParsedSessionLog {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.length === 0) throw new SessionLogFormatError('session log is empty')

  const headerLine = lines[0] as string
  let headerValue: unknown
  try {
    headerValue = JSON.parse(headerLine)
  } catch {
    throw new SessionLogFormatError('session log does not start with a valid header')
  }

  const headerResult = sessionLogHeaderSchema.safeParse(headerValue)
  if (!headerResult.success) {
    throw new SessionLogFormatError(
      `session log header is invalid: ${headerResult.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ')}`,
    )
  }
  const header = headerResult.data

  if (
    majorOfSchemaVersion(header.schemaVersion) !== majorOfSchemaVersion(TRANSCRIPT_SCHEMA_VERSION)
  ) {
    throw new SessionLogVersionError(header.schemaVersion, TRANSCRIPT_SCHEMA_VERSION)
  }

  const records: TranscriptRecord[] = []
  let truncated = false

  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] as string
    if (line.trim() === '') {
      throw new SessionLogFormatError(`session log line ${index + 1} is blank`)
    }

    const isLast = index === lines.length - 1
    let parsedLine: unknown
    try {
      parsedLine = JSON.parse(line)
    } catch {
      if (isLast) {
        truncated = true
        break
      }
      throw new SessionLogFormatError(`session log line ${index + 1} is not valid JSON`)
    }

    records.push(parseRecord(parsedLine, index + 1))
  }

  for (const [position, record] of records.entries()) {
    if (record.runId !== header.sessionId) {
      throw new SessionLogFormatError(
        `session log record ${position} belongs to run "${record.runId}", not "${header.sessionId}"`,
      )
    }
    if (record.seq !== position) {
      throw new SessionLogFormatError(
        `session log record ${position} has seq ${record.seq}; a session log must be contiguous from 0`,
      )
    }
  }

  const lastRecord = records.at(-1)
  const unterminated = lastRecord === undefined || lastRecord.kind !== 'session.completed'

  return { header, records, truncated, unterminated }
}

function parseRecord(line: unknown, lineNumber: number): TranscriptRecord {
  try {
    return parseTranscriptRecord(line)
  } catch (error) {
    if (error instanceof TranscriptSchemaVersionError) {
      throw new SessionLogVersionError(error.version, error.expectedVersion)
    }
    throw new SessionLogFormatError(
      `session log line ${lineNumber} is not a valid transcript record: ${messageOf(error)}`,
    )
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function replaySessionLog(text: string): ReplayedSession {
  const parsed = parseSessionLog(text)
  const events: SessionEvent[] = []

  for (const record of parsed.records) {
    const event = eventFromTranscriptRecord(record)
    if (event === undefined) {
      throw new SessionLogFormatError(
        `record ${record.seq} has non-event kind "${record.kind}"; a session log only stores events`,
      )
    }
    events.push(event)
  }

  return {
    ...parsed,
    events,
    jsonl: normalizedTranscriptJsonl(parsed.records),
  }
}

export function normalizedSessionLog(records: readonly TranscriptRecord[]): string {
  return normalizedTranscriptJsonl(records)
}

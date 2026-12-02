import { canonicalJson } from '@rp/shared'
import { z } from 'zod'
import {
  eventPayloadSchemas,
  isSessionEventName,
  type SessionEvent,
  type SessionEventName,
  type SessionEventPayload,
} from './events.js'
import { checkTranscriptSequence, enforceGuardResult } from './guards.js'
import {
  CONTENT_CLASS_RULE_SINCE,
  isTranscriptSchemaAtLeast,
  majorOfSchemaVersion,
  TRANSCRIPT_SCHEMA_VERSION,
  transcriptSchemaVersionSchema,
} from './version.js'

export class TranscriptSchemaVersionError extends Error {
  readonly version: string
  readonly expectedVersion: string

  constructor(version: string, expectedVersion: string) {
    super(
      `transcript schema ${version} is not readable by this build (current ${expectedVersion}); migrate it first`,
    )
    this.name = 'TranscriptSchemaVersionError'
    this.version = version
    this.expectedVersion = expectedVersion
  }
}

export const contentClassSchema = z.enum(['public', 'restricted', 'contentFree'])

export type ContentClass = z.infer<typeof contentClassSchema>

const RESTRICTED_EVENT_KINDS: ReadonlySet<SessionEventName> = new Set([
  'user.utterance.committed',
  'persona.utterance.partial',
  'persona.response.chunk',
  'persona.response.committed',
  'persona.response.cancelled',
  'director.decision',
])

const PUBLIC_NON_EVENT_KINDS: ReadonlySet<string> = new Set()

export function expectedContentClass(kind: SessionEventName): ContentClass {
  return RESTRICTED_EVENT_KINDS.has(kind) ? 'restricted' : 'contentFree'
}

const transcriptRecordBaseSchema = z.strictObject({
  schemaVersion: transcriptSchemaVersionSchema,
  runId: z.string().min(1),
  executionId: z.string().min(1).optional(),
  seq: z.int().nonnegative(),
  tSim: z.number().nonnegative(),
  tWall: z.number().nonnegative(),
  kind: z.string().min(1),
  payload: z.unknown(),
  contentClass: contentClassSchema,
})

export const transcriptRecordSchema = transcriptRecordBaseSchema.superRefine((record, ctx) => {
  if (isSessionEventName(record.kind)) {
    const payloadSchema = eventPayloadSchemas[record.kind] as z.ZodType
    const result = payloadSchema.safeParse(record.payload)
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({
          code: 'custom',
          message: issue.message,
          path: ['payload', ...issue.path],
        })
      }
    }
  }

  if (isTranscriptSchemaAtLeast(record.schemaVersion, CONTENT_CLASS_RULE_SINCE)) {
    if (isSessionEventName(record.kind)) {
      const expected = expectedContentClass(record.kind)
      if (record.contentClass !== expected) {
        ctx.addIssue({
          code: 'custom',
          message: `${record.kind} must be contentClass "${expected}", got "${record.contentClass}"`,
          path: ['contentClass'],
        })
      }
    } else if (record.contentClass === 'public' && !PUBLIC_NON_EVENT_KINDS.has(record.kind)) {
      ctx.addIssue({
        code: 'custom',
        message: `non-event record "${record.kind}" may not be contentClass "public"; use "contentFree" or "restricted"`,
        path: ['contentClass'],
      })
    }
  }
})

export type TranscriptRecord = z.infer<typeof transcriptRecordSchema>

export type EventTranscriptRecord = TranscriptRecord & {
  readonly kind: SessionEventName
  readonly payload: SessionEventPayload
}

export function parseTranscriptRecord(input: unknown): TranscriptRecord {
  const version = readSchemaVersion(input)
  if (
    version !== undefined &&
    majorOfSchemaVersion(version) !== majorOfSchemaVersion(TRANSCRIPT_SCHEMA_VERSION)
  ) {
    throw new TranscriptSchemaVersionError(version, TRANSCRIPT_SCHEMA_VERSION)
  }

  return transcriptRecordSchema.parse(input)
}

function readSchemaVersion(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const value = (input as { schemaVersion?: unknown }).schemaVersion
  if (typeof value !== 'string') return undefined
  return transcriptSchemaVersionSchema.safeParse(value).success ? value : undefined
}

export function eventFromTranscriptRecord(record: TranscriptRecord): SessionEvent | undefined {
  if (!isSessionEventName(record.kind)) return undefined

  const payload = (eventPayloadSchemas[record.kind] as z.ZodType).parse(record.payload)
  return { type: record.kind, payload } as SessionEvent
}

export const NORMALIZED_T_WALL = 0
export const NORMALIZED_EXECUTION_ID = 'normalized'

export function normalizeTranscriptRecord(record: TranscriptRecord): TranscriptRecord {
  return {
    ...record,
    tWall: NORMALIZED_T_WALL,
    executionId: NORMALIZED_EXECUTION_ID,
  }
}

export function normalizeTranscriptRecords(
  records: readonly TranscriptRecord[],
): TranscriptRecord[] {
  return records.map((record) => normalizeTranscriptRecord(record))
}

export function normalizedTranscriptJsonl(records: readonly unknown[]): string {
  const parsed = records.map((record) => parseTranscriptRecord(record))
  const sequence = checkTranscriptSequence(parsed)
  enforceGuardResult(sequence, { strict: true })

  if (parsed.length === 0) return ''

  const lines = parsed.map((record) => canonicalJson(normalizeTranscriptRecord(record)))
  return `${lines.join('\n')}\n`
}

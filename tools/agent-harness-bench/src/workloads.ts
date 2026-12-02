import { TRANSCRIPT_SCHEMA_VERSION, type TranscriptRecord } from '@rp/session-core'
import { canonicalJson, FakeClock, MemoryTranscriptSink } from '@rp/shared'

export interface SyncWorkload {
  readonly name: string
  readonly beforeEach?: () => void
  readonly run: () => void
}

export interface AsyncWorkload {
  readonly name: string
  readonly beforeEach?: () => void
  readonly run: () => Promise<void>
}

export const DEFAULT_FAKE_CLOCK_SLEEPERS = 100

const FAKE_CLOCK_ADVANCE_MS = 1_000

export function createFakeClockDispatchWorkload(
  sleeperCount = DEFAULT_FAKE_CLOCK_SLEEPERS,
): AsyncWorkload {
  if (!Number.isInteger(sleeperCount) || sleeperCount < 1) {
    throw new RangeError(`Sleeper count must be a positive integer: ${sleeperCount}`)
  }

  let clock = new FakeClock()

  return {
    name: 'fake-clock dispatch',
    beforeEach() {
      clock = new FakeClock()
      for (let index = 0; index < sleeperCount; index += 1) {
        void clock.sleep(1 + (index % 50))
      }
    },
    async run() {
      await clock.advance(FAKE_CLOCK_ADVANCE_MS)
    },
  }
}

const SAMPLE_PERSONA_TEXT =
  'I appreciate you raising that — let us compare the timeline and the budget before we commit.'

export function createTranscriptRecord(seq = 1): TranscriptRecord {
  return {
    schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
    runId: 'm0-harness-overhead',
    executionId: 'm0-harness-overhead-bench',
    seq,
    tSim: 1_234.5,
    tWall: 1_700_000_000_000,
    kind: 'persona.response.chunk',
    payload: {
      grantId: 'grant-0001',
      text: SAMPLE_PERSONA_TEXT,
      sequence: seq,
    },
    contentClass: 'restricted',
  }
}

export function createEventSerializationWorkload(): SyncWorkload {
  const record = createTranscriptRecord()

  return {
    name: 'event serialization',
    run() {
      void canonicalJson(record)
    },
  }
}

const TRANSCRIPT_APPEND_RECORD_COUNT = 64

export function createTranscriptAppendWorkload(): SyncWorkload {
  const sink = new MemoryTranscriptSink<TranscriptRecord>()
  const records = Array.from({ length: TRANSCRIPT_APPEND_RECORD_COUNT }, (_, index) =>
    createTranscriptRecord(index + 1),
  )
  let cursor = 0

  return {
    name: 'transcript append',
    run() {
      const record = records[cursor]
      cursor = (cursor + 1) % records.length
      if (record !== undefined) sink.append(record)
    },
  }
}

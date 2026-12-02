export interface TranscriptSink<Record> {
  append(record: Record): void | Promise<void>
}

export class MemoryTranscriptSink<Record> implements TranscriptSink<Record> {
  readonly records: Record[] = []

  append(record: Record): void {
    this.records.push(record)
  }

  get length(): number {
    return this.records.length
  }
}

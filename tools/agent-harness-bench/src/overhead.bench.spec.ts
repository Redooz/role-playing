import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

import { measureAsync, measureSync, type MeasurementReport } from './measure.js'
import { buildHarnessReport, writeHarnessReport, type HarnessReport } from './report.js'
import {
  createEventSerializationWorkload,
  createFakeClockDispatchWorkload,
  createTranscriptAppendWorkload,
  type AsyncWorkload,
  type SyncWorkload,
} from './workloads.js'

const DEFAULT_ITERATIONS = 500

function resolveIterations(): number {
  const raw = process.env.BENCH_ITERATIONS
  if (raw === undefined || raw.trim() === '') return DEFAULT_ITERATIONS

  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new RangeError(`BENCH_ITERATIONS must be a positive integer, received: ${raw}`)
  }
  return parsed
}

const ITERATIONS = resolveIterations()

function measureSyncWorkload(workload: SyncWorkload): MeasurementReport {
  return measureSync(workload.name, ITERATIONS, workload.run, {
    beforeEach: workload.beforeEach,
  })
}

async function measureAsyncWorkload(workload: AsyncWorkload): Promise<MeasurementReport> {
  return measureAsync(workload.name, ITERATIONS, workload.run, {
    beforeEach: workload.beforeEach,
  })
}

function formatMicros(milliseconds: number): string {
  return (milliseconds * 1_000).toFixed(2)
}

function printTable(report: HarnessReport): void {
  const columns = ['workload', 'p50 µs', 'p95 µs', 'p99 µs', 'mean µs', 'min µs', 'max µs']
  const rows = report.workloads.map((workload) => [
    workload.workload,
    formatMicros(workload.percentiles.p50),
    formatMicros(workload.percentiles.p95),
    formatMicros(workload.percentiles.p99),
    formatMicros(workload.percentiles.mean),
    formatMicros(workload.percentiles.min),
    formatMicros(workload.percentiles.max),
  ])

  const widths = columns.map((column, index) =>
    Math.max(column.length, ...rows.map((row) => row[index]?.length ?? 0)),
  )
  const formatRow = (row: readonly string[]): string =>
    row.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join('  ')

  const warmup = report.workloads[0]?.warmupIterations ?? 0
  console.log(
    `\nM0 harness overhead — ${report.iterations} measured iterations (+${warmup} warmup) per workload`,
  )
  console.log(formatRow(columns))
  for (const row of rows) console.log(formatRow(row))
  console.log(`${report.node} · ${report.platform}/${report.arch} · ${report.cpuModel}`)
}

describe('M0 harness overhead', () => {
  it(
    'measures dispatch, serialization, and transcript append, then writes the report',
    { timeout: 30_000 },
    async () => {
      const workloads: MeasurementReport[] = [
        await measureAsyncWorkload(createFakeClockDispatchWorkload()),
        measureSyncWorkload(createEventSerializationWorkload()),
        measureSyncWorkload(createTranscriptAppendWorkload()),
      ]

      const report = buildHarnessReport(workloads, ITERATIONS)
      const written = await writeHarnessReport(report)

      printTable(written.report)
      console.log(`Report: ${written.path}\n`)

      expect(report.workloads.map((workload) => workload.workload)).toEqual([
        'fake-clock dispatch',
        'event serialization',
        'transcript append',
      ])
      expect(report.workloads.every((workload) => workload.iterations === ITERATIONS)).toBe(true)
      expect(report.budgetFrozen).toBe(false)

      const persisted = JSON.parse(await readFile(written.path, 'utf8')) as HarnessReport
      expect(persisted.suite).toBe('m0-harness-overhead')
      expect(persisted.workloads).toHaveLength(3)
    },
  )
})

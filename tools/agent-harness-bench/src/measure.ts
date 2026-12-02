import { performance } from 'node:perf_hooks'

import { summarizeDurations, type PercentileSummary } from './percentiles.js'

export interface MeasurementReport {
  readonly workload: string
  readonly iterations: number
  readonly warmupIterations: number
  readonly totalMs: number
  readonly durationsMs: readonly number[]
  readonly percentiles: PercentileSummary
}

interface BaseMeasureOptions {
  readonly warmupIterations?: number
  readonly now?: () => number
}

export interface SyncMeasureOptions extends BaseMeasureOptions {
  readonly beforeEach?: (iteration: number) => void
}

export interface AsyncMeasureOptions extends BaseMeasureOptions {
  readonly beforeEach?: (iteration: number) => void | Promise<void>
}

export function measureSync(
  workload: string,
  iterations: number,
  run: () => void,
  options: SyncMeasureOptions = {},
): MeasurementReport {
  const warmupIterations = resolveWarmup(iterations, options.warmupIterations)
  const now = options.now ?? (() => performance.now())
  const durationsMs: number[] = []

  for (let iteration = 0; iteration < warmupIterations + iterations; iteration += 1) {
    options.beforeEach?.(iteration)
    const startedAt = now()
    run()
    const elapsed = now() - startedAt
    if (iteration >= warmupIterations) durationsMs.push(elapsed)
  }

  return buildReport(workload, warmupIterations, durationsMs)
}

export async function measureAsync(
  workload: string,
  iterations: number,
  run: () => void | Promise<void>,
  options: AsyncMeasureOptions = {},
): Promise<MeasurementReport> {
  const warmupIterations = resolveWarmup(iterations, options.warmupIterations)
  const now = options.now ?? (() => performance.now())
  const durationsMs: number[] = []

  for (let iteration = 0; iteration < warmupIterations + iterations; iteration += 1) {
    await options.beforeEach?.(iteration)
    const startedAt = now()
    await run()
    const elapsed = now() - startedAt
    if (iteration >= warmupIterations) durationsMs.push(elapsed)
  }

  return buildReport(workload, warmupIterations, durationsMs)
}

function resolveWarmup(iterations: number, warmupIterations: number | undefined): number {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new RangeError(`Iterations must be a positive integer: ${iterations}`)
  }

  const warmup = warmupIterations === undefined ? Math.floor(iterations / 10) : warmupIterations
  if (!Number.isInteger(warmup) || warmup < 0) {
    throw new RangeError(`Warmup iterations must be a non-negative integer: ${warmup}`)
  }
  return warmup
}

function buildReport(
  workload: string,
  warmupIterations: number,
  durationsMs: readonly number[],
): MeasurementReport {
  let totalMs = 0
  for (const duration of durationsMs) totalMs += duration

  return {
    workload,
    iterations: durationsMs.length,
    warmupIterations,
    totalMs,
    durationsMs,
    percentiles: summarizeDurations(durationsMs),
  }
}

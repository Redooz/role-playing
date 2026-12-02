export interface PercentileSummary {
  readonly count: number
  readonly min: number
  readonly max: number
  readonly mean: number
  readonly p50: number
  readonly p95: number
  readonly p99: number
}

export function quantileOfSorted(sorted: readonly number[], point: number): number {
  if (!Number.isFinite(point) || point < 0 || point > 1) {
    throw new RangeError(`Percentile point must be between 0 and 1: ${point}`)
  }
  if (sorted.length === 0) {
    throw new RangeError('Cannot compute a percentile of an empty sample')
  }

  const rank = (sorted.length - 1) * point
  const lowerIndex = Math.floor(rank)
  const upperIndex = Math.ceil(rank)
  const lower = sorted[lowerIndex]
  const upper = sorted[upperIndex]

  if (lower === undefined || upper === undefined) {
    throw new RangeError(`Percentile index out of range for sample size ${sorted.length}`)
  }
  if (lowerIndex === upperIndex) return lower
  return lower + (upper - lower) * (rank - lowerIndex)
}

export function percentile(values: readonly number[], point: number): number {
  return quantileOfSorted(sortedFinite(values), point)
}

export function summarizeDurations(values: readonly number[]): PercentileSummary {
  const sorted = sortedFinite(values)
  if (sorted.length === 0) {
    throw new RangeError('Cannot summarize an empty sample')
  }

  const count = sorted.length
  let sum = 0
  for (const value of sorted) sum += value

  return {
    count,
    min: sorted[0] as number,
    max: sorted[count - 1] as number,
    mean: sum / count,
    p50: quantileOfSorted(sorted, 0.5),
    p95: quantileOfSorted(sorted, 0.95),
    p99: quantileOfSorted(sorted, 0.99),
  }
}

function sortedFinite(values: readonly number[]): number[] {
  const sorted = [...values]
  for (const value of sorted) {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Durations must be finite numbers, received: ${String(value)}`)
    }
  }
  return sorted.sort((a, b) => a - b)
}

import { sha256Hex } from '@rp/shared'

export function deriveExecutionId(runId: string, startedAt: string): string {
  if (runId === '') throw new TypeError('runId must not be empty')
  if (Number.isNaN(Date.parse(startedAt))) {
    throw new TypeError(`startedAt must be an ISO-8601 timestamp: ${startedAt}`)
  }

  const compact = startedAt.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const digest = sha256Hex(`${runId}\u0000${startedAt}`).slice(0, 8)
  return `${runId}-${compact}-${digest}`
}

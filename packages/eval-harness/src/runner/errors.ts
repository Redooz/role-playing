import type { ManifestIssue } from './manifest.js'

export class HarnessConfigError extends Error {
  readonly issues: readonly ManifestIssue[]

  constructor(message: string, issues: readonly ManifestIssue[] = []) {
    super(message)
    this.name = 'HarnessConfigError'
    this.issues = issues
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

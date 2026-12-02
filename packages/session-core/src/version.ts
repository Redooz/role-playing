import { z } from 'zod'

export const TRANSCRIPT_SCHEMA_VERSION = '1.6.0'

export const CONTENT_CLASS_RULE_SINCE = '1.1.0'

const SEMANTIC_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

function parseSchemaVersion(version: string): readonly [number, number, number] | undefined {
  const match = SEMANTIC_VERSION.exec(version)
  if (match === null) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function majorOfSchemaVersion(version: string): number {
  const parsed = parseSchemaVersion(version)
  if (parsed === undefined) throw new TypeError(`invalid schema version "${version}"`)
  return parsed[0] as number
}

export function isTranscriptSchemaAtLeast(version: string, minimum: string): boolean {
  const actual = parseSchemaVersion(version)
  const floor = parseSchemaVersion(minimum)
  if (actual === undefined || floor === undefined) return false

  for (let index = 0; index < actual.length; index += 1) {
    const a = actual[index] as number
    const b = floor[index] as number
    if (a !== b) return a > b
  }
  return true
}

export const TRANSCRIPT_SCHEMA_VERSION_POLICY = {
  additiveChange: 'minor',
  breakingChange: 'major',
  breakingChangeRequiresTaskMigrationNote: true,
  taskMigrationNotePath: 'evals/tasks/MIGRATIONS.md',
} as const

export const transcriptSchemaVersionSchema = z
  .string()
  .regex(SEMANTIC_VERSION, 'expected a semantic version such as "1.0.0"')

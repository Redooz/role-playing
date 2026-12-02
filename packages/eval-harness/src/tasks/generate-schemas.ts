import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { taskEntrySchema, goldenEntrySchema } from './schema.js'

export const SCHEMA_FILES = {
  'task.schema.json': taskEntrySchema,
  'golden.schema.json': goldenEntrySchema,
} as const

export function expectedSchemas(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(SCHEMA_FILES).map(
      ([fileName, schema]) => [fileName, z.toJSONSchema(schema)] as const,
    ),
  )
}

export function schemaFileContents(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(expectedSchemas()).map(
      ([fileName, schema]) => [fileName, `${JSON.stringify(schema, null, 2)}\n`] as const,
    ),
  )
}

export async function writeSchemaFiles(targetDir: string): Promise<string[]> {
  await mkdir(targetDir, { recursive: true })
  const written: string[] = []
  for (const [fileName, contents] of Object.entries(schemaFileContents())) {
    const target = join(targetDir, fileName)
    await writeFile(target, contents, 'utf8')
    written.push(target)
  }
  return written
}

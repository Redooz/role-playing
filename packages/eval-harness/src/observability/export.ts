import { z } from 'zod'

export const LANGFUSE_ARTIFACT_SCHEMA_VERSION = '1.0.0'

export const langfuseExportStatusSchema = z.enum(['disabled', 'exported', 'failed'])
export type LangfuseExportStatus = z.infer<typeof langfuseExportStatusSchema>

export const langfuseArtifactSchema = z.strictObject({
  schemaVersion: z.literal(LANGFUSE_ARTIFACT_SCHEMA_VERSION),
  status: langfuseExportStatusSchema,
  executionId: z.string().min(1),
  runId: z.string().min(1),
  baseUrl: z.string().min(1).optional(),
  experimentId: z.string().min(1).optional(),
  experimentUrl: z.string().min(1).optional(),
  traceIds: z.record(z.string().min(1), z.string().min(1)),
  error: z.string().min(1).optional(),
  exportedAt: z.iso.datetime({ offset: true }).optional(),
})

export type LangfuseArtifact = z.infer<typeof langfuseArtifactSchema>

export function parseLangfuseArtifact(input: unknown): LangfuseArtifact {
  return langfuseArtifactSchema.parse(input)
}

export const JEV_MODEL = 'typesafe/jev-1.14' as const

export const JEV_GRADER_VERSION = JEV_MODEL

export const JEV_ENDPOINT = 'https://openrouter.ai/api/alpha/decisions'

export const JEV_PROVIDER_SURFACE = 'openrouter/api/alpha/decisions'

export const JEV_SMOKE_RUBRIC_VERSION = 'jev-smoke-rubric-v1'

export const JEV_SMOKE_SUITE_ID = 'jev-smoke-v1'

export const NO_EXTRACTION_VERSION = 'none'

export const JEV_DEFAULT_TIMEOUT_MS = 20_000

export const JEV_CACHE_SCHEMA_VERSION = 1

const SERVED_MODEL_PATTERN = new RegExp(
  `^${JEV_MODEL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:-\\d{8})?$`,
)

export function isPinnedServedModel(model: string): boolean {
  return SERVED_MODEL_PATTERN.test(model)
}

export const GRANDFATHERED_COMPOSITIONS = [
  'synthetic-routing/1.0.0',
  'synthetic-multi-persona-session/m3b-v1',
  'synthetic-workplace/v1',
  'synthetic-workplace-session/v1',
] as const

export function isGrandfathered(dataset: string, version: string): boolean {
  return (GRANDFATHERED_COMPOSITIONS as readonly string[]).includes(`${dataset}/${version}`)
}

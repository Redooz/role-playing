import { LANGS, type Lang } from './schema.js'

export interface TaskLocation {
  dataset: string
  version: string
  lang: Lang
  scope: string
}

export interface GoldenLocation {
  version: string
  lang: Lang
  scope: string
}

export function parseTaskLocation(pathInEvals: string): TaskLocation | undefined {
  const [kind, dataset, version, lang, ...rest] = pathInEvals.split('/')
  if (kind !== 'tasks') return undefined
  if (dataset === undefined || dataset === '') return undefined
  if (version === undefined || version === '') return undefined
  if (lang === undefined || !isLang(lang)) return undefined
  if (rest.length === 0) return undefined
  return { dataset, version, lang, scope: `${dataset}/${version}/${lang}` }
}

export function parseGoldenLocation(pathInEvals: string): GoldenLocation | undefined {
  const [kind, lang, version, ...rest] = pathInEvals.split('/')
  if (kind !== 'golden') return undefined
  if (lang === undefined || !isLang(lang)) return undefined
  if (version === undefined || version === '') return undefined
  if (rest.length === 0) return undefined
  return { version, lang, scope: `${lang}/${version}` }
}

export function relativeToEvals(displayPath: string): string {
  return displayPath.split('/').slice(1).join('/')
}

export function isLang(value: string): value is Lang {
  return (LANGS as readonly string[]).includes(value)
}

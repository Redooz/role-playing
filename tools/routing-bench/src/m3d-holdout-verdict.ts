import type { RoutingArmLanguageReport } from '@rp/eval-harness'

export interface HoldoutTargets {
  readonly speakFloor: number
  readonly silenceFloor: number
  readonly incumbentSpeakRate: number
  readonly incumbentSilenceRate: number
}

export const HOLDOUT_TARGETS: Readonly<Record<'en' | 'fr', HoldoutTargets>> = {
  en: {
    speakFloor: 0.826,
    silenceFloor: 0.75,
    incumbentSpeakRate: 13 / 17,
    incumbentSilenceRate: 8 / 12,
  },
  fr: {
    speakFloor: 0.768,
    silenceFloor: 0.75,
    incumbentSpeakRate: 11 / 17,
    incumbentSilenceRate: 8 / 12,
  },
}

export interface VerdictCheck {
  readonly id: 'complete' | 'speak' | 'silence' | 'incumbent_speak' | 'incumbent_silence'
  readonly ok: boolean
  readonly actual: number | null
  readonly required: number | null
}

export interface ArmVerdict {
  readonly armId: string
  readonly lang: 'en' | 'fr'
  readonly n: number
  readonly completed: number
  readonly incomplete: number
  readonly timeouts: number
  readonly speakRate: number | null
  readonly silenceRate: number | null
  readonly costPerDecision: number | null
  readonly p95Ms: number | null
  readonly fallbackRate: number | null
  readonly checks: readonly VerdictCheck[]
  readonly adoptable: boolean
  readonly reasons: readonly string[]
}

function check(
  id: VerdictCheck['id'],
  ok: boolean,
  actual: number | null,
  required: number | null,
): VerdictCheck {
  return { id, ok, actual, required }
}

type RateMetric = 'speak' | 'silence'

interface Requirement {
  readonly id: VerdictCheck['id']
  readonly metric: RateMetric
  readonly required: number
  readonly incumbent: boolean
}

function atLeast(actual: number | null, required: number): boolean {
  return actual !== null && actual >= required
}

function describe(metric: RateMetric, actual: number | null, required: number, incumbent: boolean) {
  if (actual === null) return `no completed ${metric} decision, so its rate cannot be read`
  const floor = `${incumbent ? 'the incumbent ' : ''}${required.toFixed(3)}`
  return `${metric} rate ${actual.toFixed(3)} is below ${floor}`
}

export function armVerdict(arm: RoutingArmLanguageReport, targets: HoldoutTargets): ArmVerdict {
  const rates: Readonly<Record<RateMetric, number | null>> = {
    speak: arm.classes.speak.rate,
    silence: arm.classes.silence.rate,
  }
  const costPerDecision =
    arm.usage.costUsd !== null && arm.completed > 0 ? arm.usage.costUsd / arm.completed : null

  const requirements: readonly Requirement[] = [
    { id: 'speak', metric: 'speak', required: targets.speakFloor, incumbent: false },
    { id: 'silence', metric: 'silence', required: targets.silenceFloor, incumbent: false },
    {
      id: 'incumbent_speak',
      metric: 'speak',
      required: targets.incumbentSpeakRate,
      incumbent: true,
    },
    {
      id: 'incumbent_silence',
      metric: 'silence',
      required: targets.incumbentSilenceRate,
      incumbent: true,
    },
  ]
  const checks: VerdictCheck[] = [
    check('complete', arm.incomplete === 0, arm.completed, arm.n),
    ...requirements.map((requirement) =>
      check(
        requirement.id,
        atLeast(rates[requirement.metric], requirement.required),
        rates[requirement.metric],
        requirement.required,
      ),
    ),
  ]

  const floorMet: Readonly<Record<RateMetric, boolean>> = {
    speak: atLeast(rates.speak, targets.speakFloor),
    silence: atLeast(rates.silence, targets.silenceFloor),
  }
  const reasons: string[] = []
  if (arm.incomplete > 0) {
    reasons.push(
      `${arm.incomplete} infrastructure-incomplete decisions; a failed call is not a 'no'`,
    )
  }
  for (const requirement of requirements) {
    if (requirement.incumbent && !floorMet[requirement.metric]) continue
    if (atLeast(rates[requirement.metric], requirement.required)) continue
    reasons.push(
      describe(
        requirement.metric,
        rates[requirement.metric],
        requirement.required,
        requirement.incumbent,
      ),
    )
  }

  return {
    armId: arm.armId,
    lang: arm.lang,
    n: arm.n,
    completed: arm.completed,
    incomplete: arm.incomplete,
    timeouts: arm.timeouts,
    speakRate: rates.speak,
    silenceRate: rates.silence,
    costPerDecision,
    p95Ms: arm.latencyMs?.p95 ?? null,
    fallbackRate: arm.fallbackRate,
    checks,
    adoptable: checks.every((entry) => entry.ok),
    reasons,
  }
}

export interface ArmRanking {
  readonly armId: string
  readonly worstSpeakRate: number
  readonly worstSilenceRate: number
  readonly costPerDecision: number
  readonly worstP95Ms: number
  readonly worstFallbackRate: number
}

export interface HoldoutSelection {
  readonly adoptableArmIds: readonly string[]
  readonly adoptedArmId: string | null
  readonly ranking: readonly ArmRanking[]
  readonly reason: string
}

function compareRanking(left: ArmRanking, right: ArmRanking): number {
  if (left.worstSpeakRate !== right.worstSpeakRate) {
    return right.worstSpeakRate - left.worstSpeakRate
  }
  if (left.worstSilenceRate !== right.worstSilenceRate) {
    return right.worstSilenceRate - left.worstSilenceRate
  }
  if (left.costPerDecision !== right.costPerDecision) {
    return left.costPerDecision - right.costPerDecision
  }
  if (left.worstP95Ms !== right.worstP95Ms) return left.worstP95Ms - right.worstP95Ms
  if (left.worstFallbackRate !== right.worstFallbackRate) {
    return left.worstFallbackRate - right.worstFallbackRate
  }
  return left.armId.localeCompare(right.armId)
}

function readable(values: readonly (number | null)[]): readonly number[] | null {
  return values.every((value): value is number => value !== null) ? values : null
}

function rankingOf(armId: string, verdicts: readonly ArmVerdict[]): ArmRanking | null {
  const speakRates = readable(verdicts.map((verdict) => verdict.speakRate))
  const silenceRates = readable(verdicts.map((verdict) => verdict.silenceRate))
  const p95 = readable(verdicts.map((verdict) => verdict.p95Ms))
  const fallback = readable(verdicts.map((verdict) => verdict.fallbackRate))
  const costs = readable(verdicts.map((verdict) => verdict.costPerDecision))
  if (
    speakRates === null ||
    silenceRates === null ||
    p95 === null ||
    fallback === null ||
    costs === null
  ) {
    return null
  }

  const completed = verdicts.reduce((total, verdict) => total + verdict.completed, 0)
  const spend = verdicts.reduce(
    (total, verdict, index) => total + (costs[index] ?? 0) * verdict.completed,
    0,
  )
  return {
    armId,
    worstSpeakRate: Math.min(...speakRates),
    worstSilenceRate: Math.min(...silenceRates),
    costPerDecision: spend / completed,
    worstP95Ms: Math.max(...p95),
    worstFallbackRate: Math.max(...fallback),
  }
}

const REQUIRED_LANGUAGES: readonly ArmVerdict['lang'][] = ['en', 'fr']

function coversEveryRequiredLanguage(list: readonly ArmVerdict[]): boolean {
  const seen = new Set(list.map((verdict) => verdict.lang))
  return REQUIRED_LANGUAGES.every((lang) => seen.has(lang))
}

function groupByArm(verdicts: readonly ArmVerdict[]): Map<string, ArmVerdict[]> {
  const byArm = new Map<string, ArmVerdict[]>()
  for (const verdict of verdicts) {
    const list = byArm.get(verdict.armId)
    if (list === undefined) byArm.set(verdict.armId, [verdict])
    else list.push(verdict)
  }
  return byArm
}

export function selectHoldoutArm(verdicts: readonly ArmVerdict[]): HoldoutSelection {
  const adoptable: [string, ArmVerdict[]][] = []
  for (const [armId, list] of groupByArm(verdicts)) {
    if (!coversEveryRequiredLanguage(list)) continue
    if (list.every((verdict) => verdict.adoptable)) adoptable.push([armId, list])
  }
  const adoptableArmIds = adoptable.map(([armId]) => armId)

  if (adoptableArmIds.length === 0) {
    return {
      adoptableArmIds: [],
      adoptedArmId: null,
      ranking: [],
      reason:
        'no arm clears every floor in both languages; no arm is adopted and no arm is a winner',
    }
  }

  if (adoptable.length === 1) {
    const [armId, list] = adoptable[0]!
    const ranked = rankingOf(armId, list)
    return {
      adoptableArmIds,
      adoptedArmId: armId,
      ranking: ranked === null ? [] : [ranked],
      reason: `adopted ${armId} as the only arm that clears every floor in both languages`,
    }
  }

  const ranking = adoptable
    .flatMap(([armId, list]) => {
      const ranked = rankingOf(armId, list)
      return ranked === null ? [] : [ranked]
    })
    .sort(compareRanking)

  if (ranking.length !== adoptableArmIds.length) {
    return {
      adoptableArmIds,
      adoptedArmId: null,
      ranking,
      reason: 'an adoptable arm has no readable ranking key; no arm is adopted',
    }
  }
  const adopted = ranking[0]!
  return {
    adoptableArmIds,
    adoptedArmId: adopted.armId,
    ranking,
    reason: `adopted ${adopted.armId} by the pre-registered order: worst speak rate, worst silence rate, cost per decision, worst p95, worst fallback rate`,
  }
}

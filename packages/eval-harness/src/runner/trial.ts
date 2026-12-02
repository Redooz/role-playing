import { FakeClock, createSeededRandom, sha256Hex, type SeededRandom } from '@rp/shared'
import type { Lang, TaskEntry } from '../tasks/schema.js'
import type { CompletionProvider } from './canned-provider.js'

const DEFAULT_TRIAL_TIMEOUT_MS = 30_000
const DEFAULT_STOP_GRACE_MS = 1_000

export class TrialTimeoutError extends Error {
  readonly trialId: string
  readonly timeoutMs: number
  readonly stopped: boolean

  constructor(trialId: string, timeoutMs: number, stopped = true) {
    super(
      stopped
        ? `trial ${trialId} exceeded its ${timeoutMs} ms timeout; the provider or stream is stalled`
        : `trial ${trialId} exceeded its ${timeoutMs} ms timeout and did not stop within the grace window; treating the trial as an infrastructure failure`,
    )
    this.name = 'TrialTimeoutError'
    this.trialId = trialId
    this.timeoutMs = timeoutMs
    this.stopped = stopped
  }
}

export type ProviderFactory = () => CompletionProvider

export interface TrialEnvironment {
  readonly trialId: string
  readonly seed: number
  readonly clock: FakeClock
  readonly random: SeededRandom
  readonly provider: CompletionProvider
  readonly task: TaskEntry
  readonly timeoutMs: number
  dispose(): Promise<void>
}

export interface CreateTrialEnvironmentOptions {
  readonly masterSeed: number
  readonly round: number
  readonly task: TaskEntry
  readonly providerFactory: ProviderFactory
  readonly timeoutMs?: number
}

export function deriveTrialSeed(
  masterSeed: number,
  round: number,
  lang: Lang,
  taskId: string,
): number {
  if (!Number.isInteger(masterSeed) || masterSeed < 0) {
    throw new TypeError(`masterSeed must be a non-negative integer: ${masterSeed}`)
  }
  if (!Number.isInteger(round) || round < 0) {
    throw new TypeError(`round must be a non-negative integer: ${round}`)
  }

  const digest = sha256Hex([masterSeed, round, lang, taskId].join('\u0000'))
  return Number.parseInt(digest.slice(0, 8), 16)
}

export function createTrialEnvironment(options: CreateTrialEnvironmentOptions): TrialEnvironment {
  const { masterSeed, round, task, providerFactory } = options
  const timeoutMs = options.timeoutMs ?? DEFAULT_TRIAL_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError(`timeoutMs must be a positive integer: ${timeoutMs}`)
  }

  const seed = deriveTrialSeed(masterSeed, round, task.lang, task.id)
  const trialTask = structuredClone(task)
  const provider = providerFactory()
  let disposed = false

  return {
    trialId: `${round}:${task.lang}:${task.id}`,
    seed,
    clock: new FakeClock(0),
    random: createSeededRandom(seed),
    provider,
    task: trialTask,
    timeoutMs,
    async dispose() {
      if (disposed) return
      disposed = true
      await provider.dispose?.()
    },
  }
}

export async function withTrialTimeout<T>(
  trial: Pick<TrialEnvironment, 'trialId' | 'timeoutMs'>,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const workPromise = work(controller.signal)
  workPromise.catch(() => undefined)
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new TrialTimeoutError(trial.trialId, trial.timeoutMs))
    }, trial.timeoutMs)
  })

  try {
    return await Promise.race([workPromise, timeout])
  } catch (error) {
    if (error instanceof TrialTimeoutError) {
      const graceMs = Math.max(1, Math.min(DEFAULT_STOP_GRACE_MS, trial.timeoutMs))
      const stopped = await settleWithin(
        workPromise.then(
          () => true as const,
          () => true as const,
        ),
        graceMs,
      ).then(
        () => true,
        () => false,
      )
      throw new TrialTimeoutError(trial.trialId, trial.timeoutMs, stopped)
    }
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function settleWithin<T>(
  promise: Promise<T>,
  ms: number,
  message = `operation did not settle within ${ms} ms`,
): Promise<T> {
  promise.catch(() => undefined)
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export interface EnvironmentSnapshot {
  restore(): void
}

export function snapshotEnvironment(source: NodeJS.ProcessEnv = process.env): EnvironmentSnapshot {
  const snapshot = { ...source }

  return {
    restore() {
      for (const key of Object.keys(source)) {
        if (!Object.hasOwn(snapshot, key)) delete source[key]
      }
      for (const [key, value] of Object.entries(snapshot)) {
        if (value === undefined) delete source[key]
        else source[key] = value
      }
    },
  }
}

import type { ObservationPlan } from './plan.js'

export interface ObservationReceipt {
  readonly experimentId: string
  readonly experimentUrl?: string
  readonly traceIds: Readonly<Record<string, string>>
}

export interface EvaluationObserver {
  observe(plan: ObservationPlan): Promise<ObservationReceipt>
  shutdown(): Promise<void>
}

export interface ObserverConfig {
  readonly baseUrl: string
  readonly publicKey: string
  readonly secretKey: string
  readonly projectId?: string
}

export type ObserverFactory = (config: ObserverConfig) => Promise<EvaluationObserver>

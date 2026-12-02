import { mkdir, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { MeasurementReport } from './measure.js'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

export const DEFAULT_REPORT_PATH = join(
  REPO_ROOT,
  'evals',
  'results',
  'm0-harness-overhead',
  'bench.json',
)

export interface HarnessReport {
  readonly schemaVersion: 1
  readonly suite: 'm0-harness-overhead'
  readonly note: 'M0 harness overhead only; no latency budget is frozen.'
  readonly budgetFrozen: false
  readonly generatedAt: string
  readonly node: string
  readonly platform: string
  readonly arch: string
  readonly cpuModel: string
  readonly cpuCount: number
  readonly iterations: number
  readonly workloads: readonly MeasurementReport[]
}

export function buildHarnessReport(
  workloads: readonly MeasurementReport[],
  iterations: number,
): HarnessReport {
  const processors = cpus()

  return {
    schemaVersion: 1,
    suite: 'm0-harness-overhead',
    note: 'M0 harness overhead only; no latency budget is frozen.',
    budgetFrozen: false,
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpuModel: processors[0]?.model ?? 'unknown',
    cpuCount: processors.length,
    iterations,
    workloads,
  }
}

export interface HarnessReportArtifact {
  readonly report: HarnessReport
  readonly path: string
}

export async function writeHarnessReport(
  report: HarnessReport,
  filePath = DEFAULT_REPORT_PATH,
): Promise<HarnessReportArtifact> {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  return { report, path: filePath }
}

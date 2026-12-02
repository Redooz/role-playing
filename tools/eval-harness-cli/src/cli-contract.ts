import type {
  Grader,
  ObserverFactory,
  ProviderFactory,
  SessionDirectorWiring,
  TaskEntry,
} from '@rp/eval-harness'

export interface CliIo {
  out(line: string): void
  err(line: string): void
}

export interface CliDeps {
  repoRoot?: string
  jevCacheDir?: string
  wallClock?: () => number
  codeSha?: string
  env?: NodeJS.ProcessEnv
  observerFactory?: ObserverFactory
  providerFactory?: ProviderFactory
  directorFactory?: (task: TaskEntry) => SessionDirectorWiring | undefined
  simulatedUserProviderFactory?: ProviderFactory
  grader?: Grader
}

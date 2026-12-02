import type { DirectorDecision, DirectorInput, DirectorPort } from './contracts.js'

export interface CannedDirectorOptions {
  readonly modelId?: string
}

export function createCannedDirector(
  decisions: readonly DirectorDecision[],
  options: CannedDirectorOptions = {},
): DirectorPort {
  let index = 0
  return {
    modelId: options.modelId ?? 'canned/director',
    async decide(): Promise<DirectorDecision> {
      const decision = decisions[index]
      if (decision === undefined) {
        throw new Error(`canned director has no decision for call ${index + 1}`)
      }
      index += 1
      return decision
    },
  }
}

export function createCallbackDirector(
  decide: (input: DirectorInput) => DirectorDecision | Promise<DirectorDecision>,
  options: CannedDirectorOptions = {},
): DirectorPort {
  return {
    modelId: options.modelId ?? 'canned/director',
    decide: async (input) => decide(input),
  }
}

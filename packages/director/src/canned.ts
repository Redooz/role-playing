import type { DirectorDecision, DirectorInput, DirectorPort } from './contracts.js'

/**
 * Deterministic Director for unit tests and canned replay (V1 D3).
 *
 * It returns the scripted decisions in order. Running out is a hard error: a
 * test that wanted another decision should have scripted one, and a silent
 * neutral fallback would hide that.
 */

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

/** A single callback Director; handy for one-off behaviour in a test. */
export function createCallbackDirector(
  decide: (input: DirectorInput) => DirectorDecision | Promise<DirectorDecision>,
  options: CannedDirectorOptions = {},
): DirectorPort {
  return {
    modelId: options.modelId ?? 'canned/director',
    decide: async (input) => decide(input),
  }
}

import {
  directorDecisionSchema,
  YIELD_SPEAKER,
  type DirectorCue,
  type DirectorDecision,
} from './contracts.js'

export type DirectorParseFailure = 'invalid_json' | 'invalid_decision'

export class DirectorParseError extends Error {
  readonly reason: DirectorParseFailure

  constructor(reason: DirectorParseFailure, message: string) {
    super(message)
    this.name = 'DirectorParseError'
    this.reason = reason
  }
}

export interface DirectorParseContext {
  readonly eligiblePersonas: readonly string[]
  readonly phases: readonly string[]
  readonly currentPhase: string
}

export function parseDirectorDecision(
  raw: string,
  context: DirectorParseContext,
): DirectorDecision {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim())
  } catch (error) {
    throw new DirectorParseError(
      'invalid_json',
      `director output is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const result = directorDecisionSchema.safeParse(parsed)
  if (!result.success) {
    throw new DirectorParseError(
      'invalid_decision',
      `director output failed the decision schema: ${result.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')}`,
    )
  }

  const decision = result.data
  if (decision.speaker !== YIELD_SPEAKER && !context.eligiblePersonas.includes(decision.speaker)) {
    throw new DirectorParseError(
      'invalid_decision',
      `director chose "${decision.speaker}", which is not an eligible persona`,
    )
  }

  if (decision.nextPhase !== undefined) {
    assertMonotonicPhase(decision.nextPhase, context)
  }

  const cueNote = sanitizeCueNote(decision.cueNote)

  return {
    speaker: decision.speaker,
    cue: decision.cue,
    closure: decision.closure,
    ...(decision.nextPhase === undefined ? {} : { nextPhase: decision.nextPhase }),
    ...(cueNote === undefined ? {} : { cueNote }),
  }
}

function assertMonotonicPhase(nextPhase: string, context: DirectorParseContext): void {
  const nextIndex = context.phases.indexOf(nextPhase)
  if (nextIndex === -1) {
    throw new DirectorParseError(
      'invalid_decision',
      `director chose undeclared phase "${nextPhase}"`,
    )
  }
  const currentIndex = context.phases.indexOf(context.currentPhase)
  if (currentIndex === -1) return
  if (nextIndex < currentIndex) {
    throw new DirectorParseError(
      'invalid_decision',
      `director moved backwards from "${context.currentPhase}" to "${nextPhase}", which is not monotonic`,
    )
  }
}

export function sanitizeCueNote(note: string | undefined): string | undefined {
  if (note === undefined) return undefined
  const cleaned = stripControlCharacters(note)
    .replace(/[`*_#~<>]/gu, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  return cleaned === '' ? undefined : cleaned
}

function stripControlCharacters(text: string): string {
  let result = ''
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    result += code < 32 || code === 127 ? ' ' : character
  }
  return result
}

export const DIRECTOR_CUE_ORDER: readonly DirectorCue[] = [
  'push_back',
  'probe',
  'clarify',
  'concede',
  'wrap_up',
  'neutral',
]

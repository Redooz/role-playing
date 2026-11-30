import { z } from 'zod'

/**
 * Fast Director contract (V1 D3).
 *
 * The Director is pure NLP: it reads the scenario arc and the recent turns and
 * returns one compact decision. Concurrency safety stays in `turn-arbiter`;
 * nothing here mints grants, reads a clock or touches a provider.
 */

/** Tactical cue for the next persona turn. Mirrors the persona-kit turn stage. */
export const directorCueSchema = z.enum([
  'push_back',
  'probe',
  'clarify',
  'concede',
  'wrap_up',
  'neutral',
])

export type DirectorCue = z.infer<typeof directorCueSchema>

/** How the Director wants the conversation to end. */
export const directorClosureSchema = z.enum(['none', 'wrap_up_next', 'already_closed'])

export type DirectorClosure = z.infer<typeof directorClosureSchema>

export const directorPersonaSchema = z.strictObject({
  id: z.string().min(1),
  displayName: z.string().min(1),
  role: z.string().min(1),
  /** One-line role perspective in this scenario. */
  stance: z.string().min(1),
})

export type DirectorPersona = z.infer<typeof directorPersonaSchema>

export const directorTurnSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1),
})

export type DirectorTurn = z.infer<typeof directorTurnSchema>

export const directorInputSchema = z.strictObject({
  /** Two-sentence setting plus the learner's role. */
  scenarioBrief: z.string().min(1),
  currentPhase: z.string().min(1),
  /** What lets the arc advance out of the current phase. */
  exitSignal: z.string().min(1).optional(),
  personas: z.array(directorPersonaSchema).min(1),
  /** Personas the Director may choose, or none for a hard yield. */
  eligiblePersonas: z.array(z.string().min(1)).min(1),
  /** Declared phase ids, in order. */
  phases: z.array(z.string().min(1)).min(1),
  /** Bounded recent history, oldest first. */
  recentTurns: z.array(directorTurnSchema).max(8),
  turnNumber: z.int().nonnegative(),
  maxTurns: z.int().positive(),
})

export type DirectorInput = z.infer<typeof directorInputSchema>

/**
 * One decision. `speaker` is a persona id or `yield`; V1 has one persona and
 * ignores the value, but V4 runs the same contract synchronously for two.
 */
export const directorDecisionSchema = z.strictObject({
  speaker: z
    .string()
    .min(1)
    .describe('an eligible persona id, or "yield" when the learner should speak next'),
  nextPhase: z.string().min(1).optional(),
  cue: directorCueSchema,
  closure: directorClosureSchema,
  /** Optional single-line pushback hint, at most 60 characters. */
  cueNote: z.string().min(1).max(60).optional(),
})

export type DirectorDecision = z.infer<typeof directorDecisionSchema>

/** Strict JSON Schema for guided decoding. `additionalProperties: false`. */
export const DIRECTOR_DECISION_JSON_SCHEMA: Record<string, unknown> = z.toJSONSchema(
  directorDecisionSchema,
  { io: 'output' },
)

/** The one async port the session driver calls in the background. */
export interface DirectorPort {
  /** Model id used for telemetry; never a secret. */
  readonly modelId: string
  decide(input: DirectorInput, options: { readonly signal: AbortSignal }): Promise<DirectorDecision>
}

/** Prefix a decision that is a hard yield; kept here so both paths agree. */
export const YIELD_SPEAKER = 'yield'

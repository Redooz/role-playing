import { z } from 'zod'

export const directorCueSchema = z.enum([
  'push_back',
  'probe',
  'clarify',
  'concede',
  'wrap_up',
  'neutral',
])

export type DirectorCue = z.infer<typeof directorCueSchema>

export const directorClosureSchema = z.enum(['none', 'wrap_up_next', 'already_closed'])

export type DirectorClosure = z.infer<typeof directorClosureSchema>

export const directorPersonaSchema = z.strictObject({
  id: z.string().min(1),
  displayName: z.string().min(1),
  role: z.string().min(1),
  stance: z.string().min(1),
})

export type DirectorPersona = z.infer<typeof directorPersonaSchema>

export const directorTurnSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1),
})

export type DirectorTurn = z.infer<typeof directorTurnSchema>

export const directorInputSchema = z.strictObject({
  scenarioBrief: z.string().min(1),
  currentPhase: z.string().min(1),
  exitSignal: z.string().min(1).optional(),
  personas: z.array(directorPersonaSchema).min(1),
  eligiblePersonas: z.array(z.string().min(1)).min(1),
  phases: z.array(z.string().min(1)).min(1),
  recentTurns: z.array(directorTurnSchema).max(8),
  turnNumber: z.int().nonnegative(),
  maxTurns: z.int().positive(),
})

export type DirectorInput = z.infer<typeof directorInputSchema>

export const directorDecisionSchema = z.strictObject({
  speaker: z
    .string()
    .min(1)
    .describe('an eligible persona id, or "yield" when the learner should speak next'),
  nextPhase: z.string().min(1).optional(),
  cue: directorCueSchema,
  closure: directorClosureSchema,
  cueNote: z.string().min(1).max(60).optional(),
})

export type DirectorDecision = z.infer<typeof directorDecisionSchema>

export const DIRECTOR_DECISION_JSON_SCHEMA: Record<string, unknown> = z.toJSONSchema(
  directorDecisionSchema,
  { io: 'output' },
)

export interface DirectorPort {
  readonly modelId: string
  decide(input: DirectorInput, options: { readonly signal: AbortSignal }): Promise<DirectorDecision>
}

export const YIELD_SPEAKER = 'yield'

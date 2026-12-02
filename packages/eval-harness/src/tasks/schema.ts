import { routingContextSchema } from '@rp/routing-policy'
import { baseLanguageOfLocale, tryCanonicalizeLocale } from '@rp/shared'
import { z } from 'zod'

export const LANGS = ['en', 'fr'] as const
export const CEFR_BANDS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const
export const SPLITS = ['calibration', 'holdout'] as const

export const langSchema = z.enum(LANGS)
export const cefrBandSchema = z.enum(CEFR_BANDS)
export const splitSchema = z.enum(SPLITS)

export type Lang = z.infer<typeof langSchema>
export type CefrBand = z.infer<typeof cefrBandSchema>
export type Split = z.infer<typeof splitSchema>

export const provenanceSchema = z
  .strictObject({
    source: z.enum(['synthetic', 'recorded']),
    note: z.string().min(1).optional(),
    collectedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .superRefine((provenance, ctx) => {
    if (provenance.source === 'recorded' && provenance.collectedAt === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['collectedAt'],
        message:
          'recorded provenance must state collectedAt so retention and deletion can be scoped',
      })
    }
  })

export type Provenance = z.infer<typeof provenanceSchema>

export const turnSchema = z.strictObject({
  role: z.enum(['user', 'persona']),
  text: z.string().min(1),
})

export const taskContentSchema = z.strictObject({
  scenarioBrief: z.string().min(1).optional(),
  turns: z.array(turnSchema),
})

export const taskModeSchema = z.enum(['replay', 'session', 'routing'])

export const localeTagSchema = z
  .string()
  .min(2)
  .refine((value) => tryCanonicalizeLocale(value) !== undefined, {
    message: 'expected a canonical BCP 47 locale tag with an en or fr base language',
  })

export const SIMULATED_USER_PROFILES = ['cooperative-b2', 'vague-hesitant-b2'] as const
export const simulatedUserProfileSchema = z.enum(SIMULATED_USER_PROFILES)

export type SimulatedUserProfile = z.infer<typeof simulatedUserProfileSchema>

export const simulatedUserTaskSchema = z.strictObject({
  profile: simulatedUserProfileSchema,
  model: z.string().min(1),
  seed: z.int().nonnegative(),
  maxTurns: z.int().min(2).max(10),
})

export type SimulatedUserTask = z.infer<typeof simulatedUserTaskSchema>

export const sessionTaskSchema = z
  .strictObject({
    personaId: z.string().min(1),
    personaIds: z.array(z.string().min(1)).min(1).max(3).optional(),
    personaVersion: z.string().min(1),
    scenarioId: z.string().min(1),
    scenarioVersion: z.string().min(1),
    scriptedUserTurns: z.array(z.string().min(1)).min(1).optional(),
    simulatedUser: simulatedUserTaskSchema.optional(),
    recordedPersonaTurns: z.array(z.string().min(1)).min(1).optional(),
  })
  .superRefine((task, ctx) => {
    if ((task.scriptedUserTurns === undefined) === (task.simulatedUser === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['scriptedUserTurns'],
        message: 'a session task needs exactly one of scriptedUserTurns or simulatedUser',
      })
    }
    if (task.simulatedUser !== undefined && task.recordedPersonaTurns !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['recordedPersonaTurns'],
        message: 'a simulated-user task cannot replay recorded persona turns',
      })
    }
    if (task.simulatedUser !== undefined && (task.personaIds?.length ?? 1) > 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['personaIds'],
        message: 'V1 simulated-user tasks support single-persona sessions only',
      })
    }
  })

export type SessionTask = z.infer<typeof sessionTaskSchema>

export const routingTaskSchema = z.strictObject({
  context: routingContextSchema,
})

export type RoutingTask = z.infer<typeof routingTaskSchema>

const annotationVersionsSchema = z
  .record(z.string().min(1), z.string().min(1))
  .refine((versions) => Object.keys(versions).length > 0, {
    message: 'annotationVersions must name at least one annotation artifact',
  })

export const taskEntrySchema = z
  .strictObject({
    id: z.string().min(1),
    lang: langSchema,
    locale: localeTagSchema.optional(),
    mode: taskModeSchema.default('replay'),
    domain: z.string().min(1),
    scenarioType: z.string().min(1),
    cefrBand: cefrBandSchema,
    speakerId: z.string().min(1),
    split: splitSchema,
    provenance: provenanceSchema,
    consentScope: z.string().min(1),
    annotationVersions: annotationVersionsSchema,
    content: taskContentSchema,
    session: sessionTaskSchema.optional(),
    routing: routingTaskSchema.optional(),
  })
  .superRefine((task, ctx) => {
    if (task.locale !== undefined) {
      const canonical = tryCanonicalizeLocale(task.locale)
      if (canonical !== undefined && baseLanguageOfLocale(canonical) !== task.lang) {
        ctx.addIssue({
          code: 'custom',
          path: ['locale'],
          message: `locale "${task.locale}" does not match base language "${task.lang}"`,
        })
      }
    }

    if (task.routing !== undefined && task.mode !== 'routing') {
      ctx.addIssue({
        code: 'custom',
        path: ['routing'],
        message: "only a routing task may carry a 'routing' block",
      })
    }

    if (task.mode === 'session') {
      if (task.session === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['session'],
          message: "a session task requires a 'session' block",
        })
      }
      if (task.routing !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['routing'],
          message: 'a session task cannot carry routing context',
        })
      }
      if (task.content.turns.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['content', 'turns'],
          message: 'a session task must not store persona turns; the model generates them',
        })
      }
      if (task.session !== undefined) {
        const personaIds = task.session.personaIds
        if (personaIds !== undefined) {
          if (new Set(personaIds).size !== personaIds.length) {
            ctx.addIssue({
              code: 'custom',
              path: ['session', 'personaIds'],
              message: 'session personaIds must not repeat',
            })
          }
          if (personaIds[0] !== task.session.personaId) {
            ctx.addIssue({
              code: 'custom',
              path: ['session', 'personaIds'],
              message: 'the first session persona must be the opening personaId',
            })
          }
        }
      }
    } else if (task.mode === 'routing') {
      if (task.routing === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['routing'],
          message: "a routing task requires a 'routing' block",
        })
      } else {
        if (task.routing.context.decisionId !== task.id) {
          ctx.addIssue({
            code: 'custom',
            path: ['routing', 'context', 'decisionId'],
            message: `routing decisionId must equal the task id "${task.id}"`,
          })
        }
        if (task.routing.context.lang !== task.lang) {
          ctx.addIssue({
            code: 'custom',
            path: ['routing', 'context', 'lang'],
            message: `routing context language "${task.routing.context.lang}" does not match task language "${task.lang}"`,
          })
        }
      }
      if (task.session !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['session'],
          message: 'a routing task cannot carry a session block',
        })
      }
      if (task.content.turns.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['content', 'turns'],
          message: 'a routing task stores its transcript in the routing context',
        })
      }
    } else {
      if (task.session !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['session'],
          message: "only a session task may carry a 'session' block",
        })
      }
      if (task.content.turns.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['content', 'turns'],
          message: 'a replay task requires at least one recorded turn',
        })
      }
    }
  })

export type TaskEntry = z.infer<typeof taskEntrySchema>

export const annotatorAgreementSchema = z.strictObject({
  annotators: z.array(z.string().min(1)).min(1),
  metric: z.string().min(1),
  value: z.number().finite().min(-1).max(1),
  measuredAt: z.iso.datetime({ offset: true }).optional(),
  notes: z.string().min(1).optional(),
})

export type AnnotatorAgreement = z.infer<typeof annotatorAgreementSchema>

export function hasMeasuredAgreement(value: unknown): boolean {
  const parsed = annotatorAgreementSchema.safeParse(value)
  if (!parsed.success) return false
  return new Set(parsed.data.annotators).size >= 2 && parsed.data.metric.length > 0
}

export const routingOutcomeLabelSchema = z
  .strictObject({
    intent: z.string().min(1),
    acceptablePersonaIds: z.array(z.string().min(1)),
    allowUserYield: z.boolean(),
    labelSource: z.enum(['agent', 'human']),
    family: z.string().min(1).optional(),
    distractor: z.boolean().optional(),
    note: z.string().min(1).optional(),
  })
  .superRefine((label, ctx) => {
    if (label.acceptablePersonaIds.length === 0 && !label.allowUserYield) {
      ctx.addIssue({
        code: 'custom',
        path: ['acceptablePersonaIds'],
        message: 'a routing label must accept at least one persona or learner yield',
      })
    }
    if (new Set(label.acceptablePersonaIds).size !== label.acceptablePersonaIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['acceptablePersonaIds'],
        message: 'acceptablePersonaIds must not repeat',
      })
    }
  })

export type RoutingOutcomeLabel = z.infer<typeof routingOutcomeLabelSchema>

export const speakerLabelSchema = z
  .strictObject({
    turnIndex: z.int().nonnegative(),
    acceptablePersonaIds: z.array(z.string().min(1)),
    allowUserYield: z.boolean(),
    labelSource: z.enum(['agent', 'human']),
    family: z.string().min(1).optional(),
    distractor: z.boolean().optional(),
    note: z.string().min(1).optional(),
  })
  .superRefine((label, ctx) => {
    if (label.acceptablePersonaIds.length === 0 && !label.allowUserYield) {
      ctx.addIssue({
        code: 'custom',
        path: ['acceptablePersonaIds'],
        message: 'a speaker label must accept at least one persona or learner yield',
      })
    }
    if (new Set(label.acceptablePersonaIds).size !== label.acceptablePersonaIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['acceptablePersonaIds'],
        message: 'acceptablePersonaIds must not repeat',
      })
    }
  })

export type SpeakerLabel = z.infer<typeof speakerLabelSchema>

export const goldenEntrySchema = z
  .strictObject({
    id: z.string().min(1),
    lang: langSchema,
    locale: localeTagSchema.optional(),
    split: splitSchema,
    taskId: z.string().min(1).optional(),
    runId: z.string().min(1).optional(),
    round: z.number().int().min(0).optional(),
    trialId: z.string().min(1).optional(),
    routingLabels: z
      .strictObject({
        intent: z.string().min(1),
        expectedPersonaId: z.string().min(1),
        acceptablePersonaIds: z.array(z.string().min(1)).optional(),
        note: z.string().min(1).optional(),
      })
      .optional(),
    routingOutcome: routingOutcomeLabelSchema.optional(),
    speakerLabels: z.array(speakerLabelSchema).min(1).optional(),
    dimensionScores: z
      .record(
        z.string().min(1),
        z.strictObject({
          score: z.number().int().min(1).max(5),
          rationale: z.string().min(1).optional(),
        }),
      )
      .refine((scores) => Object.keys(scores).length > 0, {
        message: 'dimensionScores must contain at least one dimension',
      })
      .optional(),
    evidenceSpans: z.array(
      z.strictObject({
        turnIndex: z.number().int().min(0),
        textRef: z.string().min(1),
        dimension: z.string().min(1).optional(),
        note: z.string().min(1).optional(),
      }),
    ),
    pairwisePreferences: z.array(
      z.strictObject({
        opponentId: z.string().min(1),
        preference: z.enum(['self', 'opponent', 'tie']),
        presentationOrder: z.enum(['self-first', 'opponent-first']),
        blinded: z.boolean(),
        note: z.string().min(1).optional(),
      }),
    ),
    annotatorAgreement: annotatorAgreementSchema.optional(),
    status: z.enum(['draft', 'stable', 'retired']),
    notes: z.string().min(1).optional(),
  })
  .superRefine((entry, ctx) => {
    const trialFields = [entry.runId, entry.round, entry.trialId]
    const present = trialFields.filter((value) => value !== undefined).length
    if (present > 0 && present < trialFields.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['trialId'],
        message: 'runId, round and trialId must be supplied together',
      })
    }
    if (entry.trialId !== undefined && entry.round !== undefined && entry.taskId !== undefined) {
      const expected = `${entry.round}:${entry.lang}:${entry.taskId}`
      if (entry.trialId !== expected) {
        ctx.addIssue({
          code: 'custom',
          path: ['trialId'],
          message: `trialId must match "${expected}"`,
        })
      }
    }

    if (
      entry.routingLabels === undefined &&
      entry.routingOutcome === undefined &&
      entry.speakerLabels === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['routingLabels'],
        message: 'a golden entry requires routingLabels, routingOutcome or speakerLabels',
      })
    }
    if (entry.routingLabels !== undefined && entry.routingOutcome !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['routingOutcome'],
        message: 'routingLabels and routingOutcome are mutually exclusive',
      })
    }
    if (
      entry.speakerLabels !== undefined &&
      (entry.routingLabels !== undefined || entry.routingOutcome !== undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['speakerLabels'],
        message: 'speakerLabels cannot be combined with routing labels',
      })
    }
    if (entry.speakerLabels !== undefined) {
      const turns = entry.speakerLabels.map((label) => label.turnIndex)
      for (const [index, turnIndex] of turns.entries()) {
        if (index === 0 && turnIndex !== 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['speakerLabels', 0, 'turnIndex'],
            message: 'speakerLabels must start at the first user turn (index 0)',
          })
        } else if (index > 0 && turnIndex !== (turns[index - 1] ?? -1) + 1) {
          ctx.addIssue({
            code: 'custom',
            path: ['speakerLabels', index, 'turnIndex'],
            message: 'speakerLabels must cover consecutive user turns in order',
          })
        }
      }
    }
    if (entry.routingLabels !== undefined && entry.dimensionScores === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['dimensionScores'],
        message: 'a legacy routingLabels entry requires dimensionScores',
      })
    }

    if (entry.status !== 'stable') return
    if (entry.routingOutcome?.labelSource === 'agent') {
      ctx.addIssue({
        code: 'custom',
        path: ['routingOutcome', 'labelSource'],
        message:
          "agent routing labels cannot be 'stable'; only blind human double-labelling can be stable",
      })
    }
    if (entry.speakerLabels?.some((label) => label.labelSource === 'agent')) {
      ctx.addIssue({
        code: 'custom',
        path: ['speakerLabels'],
        message:
          "agent speaker labels cannot be 'stable'; only blind human double-labelling can be stable",
      })
    }
    if (!hasMeasuredAgreement(entry.annotatorAgreement)) {
      ctx.addIssue({
        code: 'custom',
        path: ['annotatorAgreement'],
        message:
          "status 'stable' requires a measured annotatorAgreement block with at least 2 distinct annotators, a metric, and a value",
      })
    }
  })

export type GoldenEntry = z.infer<typeof goldenEntrySchema>

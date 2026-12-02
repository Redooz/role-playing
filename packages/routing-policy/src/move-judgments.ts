import { z } from 'zod'

export const routingMoveJudgmentsSchema = z.strictObject({
  closingMove: z.number().min(0).max(1),
  selfAnswer: z.number().min(0).max(1),
  thinkingAloud: z.number().min(0).max(1),
  sideComment: z.number().min(0).max(1),
})

export type RoutingMoveJudgments = z.infer<typeof routingMoveJudgmentsSchema>

export const routingPersonaMoveJudgmentsSchema = routingMoveJudgmentsSchema.extend({
  directlyAddressed: z.number().min(0).max(1),
})

export type RoutingPersonaMoveJudgments = z.infer<typeof routingPersonaMoveJudgmentsSchema>

export const routingMoveJudgmentsRecordSchema = z.discriminatedUnion('scope', [
  z.strictObject({
    scope: z.literal('central'),
    move: routingMoveJudgmentsSchema,
  }),
  z.strictObject({
    scope: z.literal('persona'),
    byPersona: z.record(z.string().min(1), routingPersonaMoveJudgmentsSchema),
  }),
])

export type RoutingMoveJudgmentsRecord = z.infer<typeof routingMoveJudgmentsRecordSchema>

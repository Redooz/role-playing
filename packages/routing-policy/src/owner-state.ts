import { z } from 'zod'

export const routingOwnerSchema = z
  .strictObject({
    topic: z.string().min(1),
    keywords: z.array(z.string().min(1)).min(1),
    personaIds: z.array(z.string().min(1)).min(1),
    source: z.enum(['fact', 'objective']),
    sourceFactIndex: z.number().int().nonnegative().optional(),
    objectiveId: z.string().min(1).optional(),
  })
  .superRefine((owner, ctx) => {
    if (owner.source === 'fact') {
      if (owner.sourceFactIndex === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['sourceFactIndex'],
          message: 'a fact owner needs a source fact index',
        })
      }
      if (owner.objectiveId !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['objectiveId'],
          message: 'a fact owner cannot name an objective',
        })
      }
      return
    }

    if (owner.objectiveId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['objectiveId'],
        message: 'an objective owner needs an objective id',
      })
    }
    if (owner.sourceFactIndex !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['sourceFactIndex'],
        message: 'an objective owner cannot name a fact index',
      })
    }
  })

export type RoutingOwner = z.infer<typeof routingOwnerSchema>

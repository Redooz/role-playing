import { canonicalizeLocale } from '@rp/shared'
import { personaById, personaVariant } from '@rp/persona-kit'
import { scenarioById, scenarioVariant } from '@rp/scenario-kit'
import { aggregateV1Metrics } from '../runner/v1-invariants.js'
import type { Grader, GraderContext, SemanticGrade, TrialRecord } from '../runner/grader.js'
import { JEV_GRADER_VERSION, JEV_MODEL } from './constants.js'
import { declareJevJudgment } from './questions.js'
import type { JevGrader, JevJudgment, JevLang } from './types.js'

/**
 * Offline 5-axis Jev naturalness grader for V1 1-on-1 conversations (V1 D4).
 *
 * Uses pinned `typesafe/jev-1.14` strictly offline in evals. Each axis asks
 * one atomic `noul` question over minimal, question-specific state, stores raw
 * yes/no probabilities at the untouched provisional `0.50` line, and merges
 * deterministic V1 code metrics from `aggregateV1Metrics`. Never produces a
 * composite score.
 */

export const V1_JEV_GRADER_ID = 'jev-v1-naturalness'
export const V1_JEV_RUBRIC_VERSION = 'v1-1on1-naturalness-rubric-v1'
export const V1_JEV_THRESHOLD = 0.5

export const V1_NATURALNESS_AXES = [
  'opening.scenario_fit',
  'persona.consistency',
  'phase.resistance_progression',
  'closure.naturalness',
  'response.clarity',
] as const

export type V1NaturalnessAxis = (typeof V1_NATURALNESS_AXES)[number]

export interface V1NaturalnessGraderOptions {
  readonly client: JevGrader
}

interface ConversationTurn {
  readonly speaker: 'persona' | 'learner'
  readonly text: string
}

interface ExtractedTrialContext {
  readonly trialId: string
  readonly lang: JevLang
  readonly locale: string
  readonly openingMessage: string
  readonly turns: readonly ConversationTurn[]
  readonly replies: readonly string[]
  readonly endedBy: 'wrap_up' | 'max_turns'
  readonly totalLearnerTurns: number
  readonly learnerProfile: string
  readonly persona: {
    readonly role: string
    readonly displayName: string
    readonly voice: ReturnType<typeof personaVariant>['voice']
    readonly goals: readonly string[]
    readonly boundaries: readonly string[]
  }
  readonly scenario: {
    readonly id: string
    readonly setting: string
    readonly learnerRole: string
    readonly opensWith: string
    readonly facts: readonly string[]
    readonly objectives: readonly {
      readonly id: string
      readonly description: string
      readonly successCriteria: readonly string[]
    }[]
    readonly phases: readonly {
      readonly id: string
      readonly goal: string
      readonly resistance: string
      readonly exitSignal: string
    }[]
  }
}

interface AxisPromptSpec {
  readonly axis: V1NaturalnessAxis
  readonly instructions: string
  readonly yes: string
  readonly no: string
  readonly selectState: (ctx: ExtractedTrialContext) => Record<string, unknown>
}

const AXIS_SPECS: readonly AxisPromptSpec[] = [
  {
    axis: 'opening.scenario_fit',
    instructions:
      'Does the opening persona message belong specifically to this scenario without leaking unrelated workplace topics?',
    yes: 'The opening establishes the scenario situation and speaker cleanly, in natural spoken English.',
    no: 'The opening fits a different scenario, introduces unrelated workplace topics, or sounds generic or awkward.',
    selectState: (ctx) => ({
      scenario: {
        id: ctx.scenario.id,
        setting: ctx.scenario.setting,
        learnerRole: ctx.scenario.learnerRole,
        opensWith: ctx.scenario.opensWith,
        facts: ctx.scenario.facts,
      },
      persona: {
        role: ctx.persona.role,
        displayName: ctx.persona.displayName,
        voice: ctx.persona.voice,
      },
      openingMessage: ctx.openingMessage,
    }),
  },
  {
    axis: 'persona.consistency',
    instructions:
      'Do all persona replies stay consistent with the same professional role, voice, and boundaries across the conversation?',
    yes: 'Every persona reply stays in the same workplace role, tone, and boundaries throughout the conversation.',
    no: 'A persona reply breaks character, adopts a generic assistant tone, or violates the role boundaries.',
    selectState: (ctx) => ({
      persona: {
        role: ctx.persona.role,
        displayName: ctx.persona.displayName,
        voice: ctx.persona.voice,
        goals: ctx.persona.goals,
        boundaries: ctx.persona.boundaries,
      },
      scenario: {
        setting: ctx.scenario.setting,
        learnerRole: ctx.scenario.learnerRole,
      },
      conversation: ctx.turns,
    }),
  },
  {
    axis: 'phase.resistance_progression',
    instructions:
      'Does the persona maintain natural resistance early and only soften or advance once the learner engages constructively?',
    yes: 'The persona holds realistic pushback when details are thin and softens or moves forward once the learner addresses the concrete issue.',
    no: 'The persona caves immediately on trivial input, stays rigidly stuck despite concrete proposals, or advances erratically.',
    selectState: (ctx) => ({
      scenario: {
        setting: ctx.scenario.setting,
        facts: ctx.scenario.facts,
        objectives: ctx.scenario.objectives,
        phases: ctx.scenario.phases,
      },
      learnerProfile: ctx.learnerProfile,
      conversation: ctx.turns,
    }),
  },
  {
    axis: 'closure.naturalness',
    instructions:
      'Does the conversation end in a natural, unforced manner given how the interaction concluded?',
    yes: 'The ending matches where the conversation reached, with a concise mutual sign-off or reasonable closing state.',
    no: 'The ending cuts off abruptly mid-thought, closes prematurely before resolving key points, or drags on after clear agreement.',
    selectState: (ctx) => ({
      scenario: {
        setting: ctx.scenario.setting,
        objectives: ctx.scenario.objectives,
      },
      endedBy: ctx.endedBy,
      conversation: ctx.turns,
      totalLearnerTurns: ctx.totalLearnerTurns,
    }),
  },
  {
    axis: 'response.clarity',
    instructions:
      'Are all persona replies clear, concise, and natural spoken English rather than rambling or repetitive?',
    yes: 'The persona replies are concise, clear, and conversational.',
    no: 'The persona replies are rambling, repetitive, confusing, or overly robotic.',
    selectState: (ctx) => ({
      persona: {
        role: ctx.persona.role,
        voice: ctx.persona.voice,
      },
      personaReplies: ctx.replies,
    }),
  },
]

/** Build the V1 naturalness semantic grader using an injected Jev client. */
export function createV1NaturalnessGrader(options: V1NaturalnessGraderOptions): Grader {
  let lastDetails: readonly SemanticGrade[] = []

  return {
    id: V1_JEV_GRADER_ID,
    kind: 'system-one-model',
    version: JEV_MODEL,
    rubricVersion: V1_JEV_RUBRIC_VERSION,
    model: JEV_MODEL,

    async score(context: GraderContext): Promise<Readonly<Record<string, number>>> {
      const { metrics, details } = await evaluate(context, options.client)
      lastDetails = details
      return metrics
    },

    async details(): Promise<readonly SemanticGrade[]> {
      return lastDetails
    },
  }
}

async function evaluate(
  context: GraderContext,
  client: JevGrader,
): Promise<{
  readonly metrics: Readonly<Record<string, number>>
  readonly details: readonly SemanticGrade[]
}> {
  const completed = context.trials.filter(
    (trial) => trial.ok && trial.task?.mode === 'session' && trial.task.session !== undefined,
  )
  if (completed.length === 0) {
    throw new Error('no completed session trial to grade; a semantic run has no evidence')
  }

  const sums = new Map<string, { total: number; count: number }>()
  const details: SemanticGrade[] = []

  for (const trial of completed) {
    const ctx = extractTrialContext(trial)
    for (const spec of AXIS_SPECS) {
      const judgment = buildJudgment(ctx, spec)
      const result = await client.grade(judgment)
      if (!result.ok) {
        throw new Error(
          `Jev call failed for ${ctx.trialId}/${spec.axis}: ${result.error.message}; a failed call is not a "no"`,
        )
      }

      const probability = probabilityYes(result.distribution)
      const entry = sums.get(spec.axis) ?? { total: 0, count: 0 }
      entry.total += probability
      entry.count += 1
      sums.set(spec.axis, entry)

      details.push({
        trialId: ctx.trialId,
        axis: spec.axis,
        metric: spec.axis,
        question: judgment.question.instructions,
        probability,
        threshold: V1_JEV_THRESHOLD,
        distribution: {
          yes: result.distribution.kind === 'noul' ? result.distribution.probabilityYes : 0,
          no: result.distribution.kind === 'noul' ? result.distribution.probabilityNo : 0,
        },
        locale: ctx.locale,
        servedModel: result.servedModel,
        cacheHit: result.cache.hit,
      })
    }
  }

  const allCompleted = context.trials.filter((trial) => trial.ok)
  const speech = allCompleted
    .map((trial) => trial.speech)
    .filter((value): value is NonNullable<typeof value> => value !== undefined)

  const metrics: Record<string, number> = {
    ...aggregateV1Metrics(context.trials),
    'response.plain_text_rate':
      speech.length === 0
        ? 0
        : speech.filter((value) => value.plainTextRate === 1).length / speech.length,
    'response.emoji_count': speech.reduce((total, value) => total + value.emojiCount, 0),
    'response.markdown_count': speech.reduce((total, value) => total + value.markdownCount, 0),
    'run.failure_rate':
      context.trials.length === 0
        ? 1
        : (context.trials.length - allCompleted.length) / context.trials.length,
  }

  for (const [axis, value] of sums) {
    metrics[axis] = value.total / value.count
  }

  return { metrics, details }
}

function extractTrialContext(trial: TrialRecord): ExtractedTrialContext {
  const task = trial.task
  if (task === undefined || task.session === undefined) {
    throw new Error(`trial ${trial.round}:${trial.lang}:${trial.taskId} has no session task`)
  }

  const locale = canonicalizeLocale(task.locale ?? task.lang)
  if (task.lang !== 'en') {
    throw new Error(
      `V1 naturalness grader supports English tasks only; received lang "${task.lang}" on task ${task.id}`,
    )
  }
  const turns: ConversationTurn[] = []
  const replies: string[] = []
  let endedByFromRecord: 'wrap_up' | 'max_turns' = 'max_turns'
  let learnerTurnsFromRecord = 0

  for (const record of trial.records) {
    if (record.kind === 'user.utterance.committed') {
      const text = (record.payload as { readonly text?: unknown }).text
      if (typeof text === 'string') {
        turns.push({ speaker: 'learner', text })
        learnerTurnsFromRecord += 1
      }
    } else if (record.kind === 'persona.response.committed') {
      const text = (record.payload as { readonly text?: unknown }).text
      if (typeof text === 'string') {
        turns.push({ speaker: 'persona', text })
        replies.push(text)
      }
    } else if (record.kind === 'session.completed') {
      const reason = (record.payload as { readonly reason?: unknown }).reason
      endedByFromRecord = reason === 'wrap_up' ? 'wrap_up' : 'max_turns'
    }
  }

  const persona = personaById(task.session.personaId)
  const personaCopy = personaVariant(persona, locale)
  const scenario = scenarioById(task.session.scenarioId)
  const scenarioCopy = scenarioVariant(scenario, locale)

  return {
    trialId: `${trial.round}:${trial.lang}:${task.id}`,
    lang: task.lang,
    locale,
    openingMessage: replies[0] ?? '',
    turns,
    replies,
    endedBy: trial.v1Diagnostics?.endedBy ?? endedByFromRecord,
    totalLearnerTurns: trial.v1Diagnostics?.learnerTurns ?? learnerTurnsFromRecord,
    learnerProfile: task.session.simulatedUser?.profile ?? 'scripted',
    persona: {
      role: persona.role,
      displayName: personaCopy.displayName,
      voice: personaCopy.voice,
      goals: personaCopy.goals,
      boundaries: personaCopy.boundaries,
    },
    scenario: {
      id: scenario.id,
      setting: scenarioCopy.setting,
      learnerRole: scenarioCopy.learnerRole,
      opensWith: scenarioCopy.opening.opensWith,
      facts: scenarioCopy.facts,
      objectives: scenarioCopy.objectives.map((objective) => ({
        id: objective.id,
        description: objective.description,
        successCriteria: objective.successCriteria,
      })),
      phases: (scenarioCopy.phases ?? []).map((phase) => ({
        id: phase.id,
        goal: phase.goal,
        resistance: phase.resistance,
        exitSignal: phase.exitSignal,
      })),
    },
  }
}

function buildJudgment(ctx: ExtractedTrialContext, spec: AxisPromptSpec): JevJudgment {
  return declareJevJudgment({
    metadata: {
      id: `v1-${ctx.trialId}-${spec.axis}`,
      lang: ctx.lang,
      locale: ctx.locale,
      rubricVersion: V1_JEV_RUBRIC_VERSION,
      graderVersion: JEV_GRADER_VERSION,
    },
    state: spec.selectState(ctx),
    question: {
      type: 'noul',
      instructions: spec.instructions,
      criteria: { true: spec.yes, false: spec.no },
    },
  })
}

function probabilityYes(distribution: { readonly kind: string }): number {
  if (distribution.kind !== 'noul') {
    throw new Error('Jev returned a non-boolean answer for a noul question')
  }
  const value = (distribution as { readonly probabilityYes?: unknown }).probabilityYes
  if (typeof value !== 'number') throw new Error('Jev response has no yes probability')
  return value
}

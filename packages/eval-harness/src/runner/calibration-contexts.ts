import { buildSessionRoutingContext, personaById } from '@rp/persona-kit'
import { scenarioById } from '@rp/scenario-kit'
import {
  eventFromTranscriptRecord,
  parseTranscriptRecord,
  type SessionEvent,
} from '@rp/session-core'
import type { GoldenEntry, SpeakerLabel, TaskEntry } from '../tasks/schema.js'
import type { RoutingComparisonTask } from './routing-comparison.js'

export interface HistoryTurn {
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly personaId?: string
}

export interface SessionHistory {
  readonly turns: readonly HistoryTurn[]
  readonly decisionTurnIds: readonly string[]
}

export function eventsFromTranscriptJsonl(text: string): readonly SessionEvent[] {
  const events: SessionEvent[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const event = eventFromTranscriptRecord(parseTranscriptRecord(JSON.parse(line)))
    if (event !== undefined) events.push(event)
  }
  return events
}

export class CalibrationHistoryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CalibrationHistoryError'
  }
}

function personaIdOfGrant(events: readonly SessionEvent[]): ReadonlyMap<string, string> {
  const grants = new Map<string, string>()
  for (const event of events) {
    if (event.type !== 'turn.granted') continue
    grants.set(event.payload.grant.grantId, event.payload.grant.personaId)
  }
  return grants
}

export function sessionHistoryFromEvents(events: readonly SessionEvent[]): SessionHistory {
  const grants = personaIdOfGrant(events)
  const turns: HistoryTurn[] = []
  const openings: string[] = []

  for (const event of events) {
    if (event.type === 'persona.response.committed') {
      turns.push({
        role: 'assistant',
        content: event.payload.text,
        personaId: grants.get(event.payload.grantId),
      })
      continue
    }
    if (event.type === 'user.utterance.committed') {
      turns.push({ role: 'user', content: event.payload.text })
      continue
    }
    if (event.type === 'turn.opened') openings.push(event.payload.turnId)
  }

  return { turns, decisionTurnIds: openings.slice(1) }
}

function userTurnIndexes(turns: readonly HistoryTurn[]): readonly number[] {
  const indexes: number[] = []
  turns.forEach((turn, index) => {
    if (turn.role === 'user') indexes.push(index)
  })
  return indexes
}

function labelFor(label: SpeakerLabel, scenarioId: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    intent: scenarioId,
    acceptablePersonaIds: [...label.acceptablePersonaIds],
    allowUserYield: label.allowUserYield,
    labelSource: label.labelSource,
    family: label.family ?? 'unlabelled',
  }
  if (label.distractor !== undefined) payload['distractor'] = label.distractor
  return payload
}

export interface CalibrationTaskOptions {
  readonly round?: number
}

export function calibrationTasks(
  task: TaskEntry,
  golden: GoldenEntry,
  history: SessionHistory,
  options: CalibrationTaskOptions = {},
): RoutingComparisonTask[] {
  const session = task.session
  if (session === undefined) {
    throw new CalibrationHistoryError(`task ${task.id} is not a session task`)
  }
  const labels = golden.speakerLabels
  if (labels === undefined || labels.length === 0) {
    throw new CalibrationHistoryError(`golden ${golden.id} has no speaker labels`)
  }

  const personaIds = session.personaIds
  if (personaIds === undefined || personaIds.length === 0) {
    throw new CalibrationHistoryError(`task ${task.id} is not a multi-persona session task`)
  }

  const indexes = userTurnIndexes(history.turns)
  if (indexes.length !== history.decisionTurnIds.length) {
    throw new CalibrationHistoryError(
      `task ${task.id} has ${indexes.length} learner turns but ${history.decisionTurnIds.length} decision turns`,
    )
  }
  if (labels.length !== indexes.length) {
    throw new CalibrationHistoryError(
      `golden ${golden.id} has ${labels.length} labels for ${indexes.length} learner turns`,
    )
  }

  const locale = task.locale ?? task.lang
  const personas = personaIds.map((personaId) => personaById(personaId))
  const scenario = scenarioById(session.scenarioId)

  const roundSuffix = options.round === undefined ? '' : `#r${options.round}`

  return indexes.map((turnIndex, position) => {
    const turnId = history.decisionTurnIds[position]!
    const label = labels[position]!
    const context = buildSessionRoutingContext({
      turnId,
      personas,
      scenario,
      locale,
      messages: history.turns.slice(0, turnIndex + 1).map((turn) => ({
        role: turn.role,
        content: turn.content,
        personaId: turn.personaId,
      })),
    })
    return {
      taskId: `${task.id}${roundSuffix}:${turnId}`,
      lang: task.lang,
      context,
      label: labelFor(label, session.scenarioId),
    }
  })
}

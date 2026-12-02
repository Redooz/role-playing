#!/usr/bin/env node
import { createHash } from 'node:crypto'

export function labelClass(label) {
  if (label.acceptablePersonaIds.length === 0) return 'silence'
  return label.allowUserYield ? 'mixed' : 'speak'
}

export function caseIdFor(taskId, turnIndex) {
  return `case-${createHash('sha256').update(`${taskId}:${turnIndex}`).digest('hex').slice(0, 16)}`
}

export function annotatorCase(task, variant, personas, turnIndex) {
  return {
    caseId: caseIdFor(task.id, turnIndex),
    lang: task.lang,
    locale: task.locale,
    turnIndex,
    scenarioBrief: task.content.scenarioBrief ?? '',
    setting: variant.setting,
    learnerRole: variant.learnerRole,
    facts: [...variant.facts],
    objectives: variant.objectives.map((objective) => ({
      id: objective.id,
      description: objective.description,
      ...(objective.personaIds === undefined ? {} : { personaIds: [...objective.personaIds] }),
      ...(objective.keywords === undefined ? {} : { keywords: [...objective.keywords] }),
    })),
    personas,
    learnerTurns: task.session.scriptedUserTurns.slice(0, turnIndex + 1),
  }
}

export function manifestRow(task, turnIndex, expectedClass) {
  return {
    caseId: caseIdFor(task.id, turnIndex),
    taskId: task.id,
    turnIndex,
    lang: task.lang,
    locale: task.locale,
    split: task.split,
    expectedClass,
  }
}

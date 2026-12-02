export * from './scenario.js'
export * from './lookup.js'
export { deadlineExtensionScenario } from './scenarios/deadline-extension.js'
export { standupClarifyScenario } from './scenarios/standup-clarify.js'
export { standupScopeChangeScenario } from './scenarios/standup-scope-change.js'
export { postDemoHandoverScenario } from './scenarios/post-demo-handover.js'
export { declineMeetingScenario } from './scenarios/decline-meeting.js'

import { deadlineExtensionScenario } from './scenarios/deadline-extension.js'
import { standupClarifyScenario } from './scenarios/standup-clarify.js'
import { standupScopeChangeScenario } from './scenarios/standup-scope-change.js'
import { postDemoHandoverScenario } from './scenarios/post-demo-handover.js'
import { declineMeetingScenario } from './scenarios/decline-meeting.js'
import type { ScenarioSpec } from './scenario.js'

export const SCENARIOS: readonly ScenarioSpec[] = [
  deadlineExtensionScenario,
  standupClarifyScenario,
  standupScopeChangeScenario,
  postDemoHandoverScenario,
  declineMeetingScenario,
]

export const SCENARIOS_BY_ID: ReadonlyMap<string, ScenarioSpec> = new Map(
  SCENARIOS.map((scenario) => [scenario.id, scenario]),
)

export class UnknownScenarioError extends Error {
  constructor(id: string) {
    super(`unknown scenario "${id}"`)
    this.name = 'UnknownScenarioError'
  }
}

export function scenarioById(id: string): ScenarioSpec {
  const scenario = SCENARIOS_BY_ID.get(id)
  if (scenario === undefined) throw new UnknownScenarioError(id)
  return scenario
}

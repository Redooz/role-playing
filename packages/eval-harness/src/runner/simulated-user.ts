import { sanitizeSpeechText } from '@rp/shared'
import { scenarioVariant, type ScenarioSpec } from '@rp/scenario-kit'
import type { TextModelMessage } from '@rp/session-core'
import type { SimulatedUserProfile } from '../tasks/schema.js'
import {
  CannedProviderMissError,
  ProviderUnavailableError,
  type CompletionProvider,
} from './canned-provider.js'

/**
 * Simulated workplace learner for multi-turn V1 naturalness evals (V1 D4).
 *
 * Acts strictly as task input over `CompletionProvider`, never as a grader.
 * Receives scenario facts and objectives so it can participate realistically,
 * while hiding internal scenario phases (`resistance`, `exitSignal`, Director
 * cues) so phase advancement is tested naturally rather than by cue leakage.
 */

export interface SimulatedTurnMessage {
  /** `'assistant'` = AI character's reply; `'user'` = learner's own utterance. */
  readonly role: 'user' | 'assistant'
  readonly content: string
}

export interface BuildSimulatedLearnerMessagesInput {
  readonly profile: SimulatedUserProfile
  readonly scenario: ScenarioSpec
  readonly locale: string
  readonly personaDisplayName: string
  readonly personaRole: string
  readonly history: readonly SimulatedTurnMessage[]
}

const PROFILE_GUIDANCE: Readonly<Record<SimulatedUserProfile, string>> = {
  'cooperative-b2': [
    'Profile: cooperative-b2 (upper-intermediate B2 English workplace speaker).',
    '- Respond directly and naturally with concrete details, dates, numbers and trade-offs grounded in the scenario facts.',
    '- Acknowledge pushback politely, negotiate constructively and accept a clear wrap-up smoothly without dragging on.',
  ].join('\n'),
  'vague-hesitant-b2': [
    'Profile: vague-hesitant-b2 (upper-intermediate B2 English speaker who starts unsure and under-specified).',
    '- In your opening response or two, hedge softly and omit key operational details (such as exact dates, scope cuts or firm next steps) until your colleague asks clarifying questions or presses for specifics.',
    '- Once your colleague specifically probes or pushes back, gradually supply the exact scenario facts and commit to concrete next steps.',
  ].join('\n'),
}

/**
 * Build `[system, ..., user]` prompt messages for the simulated learner's next
 * turn. Excludes all scenario phase definitions (`resistance` / `exitSignal`).
 */
export function buildSimulatedLearnerMessages(
  input: BuildSimulatedLearnerMessagesInput,
): TextModelMessage[] {
  const { profile, scenario, locale, personaDisplayName, personaRole, history } = input
  const scenarioCopy = scenarioVariant(scenario, locale)

  const systemPrompt = [
    `You are playing the workplace learner role: ${scenarioCopy.learnerRole}.`,
    `Setting: ${scenarioCopy.setting}`,
    `You are speaking in real time with ${personaDisplayName} (${personaRole}).`,
    '',
    'Scenario facts you know:',
    ...scenarioCopy.facts.map((fact) => `- ${fact}`),
    '',
    'Your goals in this conversation:',
    ...scenarioCopy.objectives.map(
      (objective) => `- ${objective.description} (${objective.successCriteria.join('; ')})`,
    ),
    '',
    PROFILE_GUIDANCE[profile],
    '',
    'Reply rules:',
    '- Reply as natural spoken English only, in 1 to 3 concise sentences.',
    '- Plain text only: no Markdown, no bullet lists, no emojis, no stage directions in brackets, and no speaker label prefixes.',
    `- Stay strictly in character as ${scenarioCopy.learnerRole}; never speak for ${personaDisplayName}.`,
  ].join('\n')

  // From the learner model's viewpoint, the colleague is the 'user' prompt and
  // prior learner turns are its own 'assistant' outputs.
  const mappedHistory: TextModelMessage[] = history.map((entry) => ({
    role: entry.role === 'assistant' ? 'user' : 'assistant',
    content: entry.content,
  }))

  const messages: TextModelMessage[] = [{ role: 'system', content: systemPrompt }, ...mappedHistory]
  if (messages.at(-1)?.role !== 'user') {
    messages.push({
      role: 'user',
      content: 'Reply next in character based on the scenario setting and your goals.',
    })
  }

  return messages
}

/** Clean learner text to plain spoken text; throws when empty after filtering. */
export function sanitizeLearnerTurn(raw: string): string {
  const cleaned = sanitizeSpeechText(raw).trim()
  if (cleaned.length === 0) {
    throw new Error('simulated learner produced an empty utterance after plain-text filtering')
  }
  return cleaned
}

export interface CreateSimulatedLearnerOptions {
  readonly provider: CompletionProvider
  readonly taskId: string
  readonly profile: SimulatedUserProfile
  readonly scenario: ScenarioSpec
  readonly locale: string
  readonly personaDisplayName: string
  readonly personaRole: string
  readonly seed: number
  readonly signal?: AbortSignal
}

export interface SimulatedLearner {
  next(history: readonly SimulatedTurnMessage[], turnIndex: number): Promise<string>
}

/** Create a simulated workplace learner backed by an injected `CompletionProvider`. */
export function createSimulatedLearner(options: CreateSimulatedLearnerOptions): SimulatedLearner {
  const { provider, taskId, profile, scenario, locale, personaDisplayName, personaRole, seed } =
    options

  return {
    async next(history: readonly SimulatedTurnMessage[], turnIndex: number): Promise<string> {
      const messages = buildSimulatedLearnerMessages({
        profile,
        scenario,
        locale,
        personaDisplayName,
        personaRole,
        history,
      })

      let raw = ''
      try {
        const stream = provider.complete(
          {
            provider: 'simulated-user',
            model: provider.label,
            messages,
            metadata: {
              taskId,
              profile,
              turnIndex: String(turnIndex),
              seed: String(seed),
            },
          },
          options.signal === undefined ? undefined : { signal: options.signal },
        )

        for await (const chunk of stream) {
          raw += chunk.text
        }
      } catch (error) {
        if (options.signal?.aborted === true) throw error
        if (error instanceof ProviderUnavailableError || error instanceof CannedProviderMissError) {
          throw error
        }
        const message = error instanceof Error ? error.message : String(error)
        throw new ProviderUnavailableError(
          `simulated learner provider failed on ${taskId} turn ${turnIndex}: ${message}`,
          provider.label,
        )
      }

      return sanitizeLearnerTurn(raw)
    },
  }
}

import { createCallbackDirector, type DirectorInput, type DirectorPort } from '@rp/director'
import type { DirectorRegistration, SessionDirectorWiring, TaskEntry } from '@rp/eval-harness'
import { personaById, personaVariant, renderTurnStageDirection } from '@rp/persona-kit'
import {
  LIVEKIT_INFERENCE_DEFAULT_BASE_URL,
  createLiveKitDirector,
  type DirectorLlmAdapterOptions,
} from '@rp/pipeline'
import { scenarioById, scenarioVariant } from '@rp/scenario-kit'
import type { SessionDirectorContext } from '@rp/session-core'
import { canonicalizeLocale } from '@rp/shared'
import { optionalLiveEnv, requireLiveEnv } from './live-provider.js'

/**
 * CLI factory for V1 async phase Director wiring (V1 D4).
 *
 * Mirrors `apps/cli/src/director.adapter.ts` so live simulated-user runs drive
 * the exact same `DirectorInput` contract and plain-text turn stage renderer
 * used by the CLI.
 */

export interface DirectorFactoryOptions {
  readonly config: DirectorRegistration
  readonly env: NodeJS.ProcessEnv
  /** Override adapter creation in tests without network calls. */
  readonly createDirector?: (options: DirectorLlmAdapterOptions) => DirectorPort
}

/** Build a per-task Director wiring factory from manifest registration. */
export function createDirectorFactory(
  options: DirectorFactoryOptions,
): (task: TaskEntry) => SessionDirectorWiring | undefined {
  const { config, env } = options

  const liveKitCredentials =
    config.mode === 'canned'
      ? undefined
      : {
          apiKey: requireLiveEnv(env, 'LIVEKIT_API_KEY'),
          apiSecret: requireLiveEnv(env, 'LIVEKIT_API_SECRET'),
          baseUrl:
            optionalLiveEnv(env, 'LIVEKIT_INFERENCE_URL') ?? LIVEKIT_INFERENCE_DEFAULT_BASE_URL,
        }

  return (task: TaskEntry): SessionDirectorWiring | undefined => {
    if (task.mode !== 'session' || task.session === undefined) return undefined
    if ((task.session.personaIds?.length ?? 1) > 1) return undefined

    const locale = canonicalizeLocale(task.locale ?? task.lang)
    const scenario = scenarioById(task.session.scenarioId)
    const scenarioCopy = scenarioVariant(scenario, locale)
    const phases = scenarioCopy.phases ?? []
    if (phases.length === 0) return undefined

    const persona = personaById(task.session.personaId)
    const personaCopy = personaVariant(persona, locale)
    const director: DirectorPort =
      liveKitCredentials === undefined
        ? createCallbackDirector(
            (input) => ({
              speaker: input.eligiblePersonas[0] ?? 'manager',
              cue: 'neutral',
              closure: 'none',
            }),
            { modelId: config.model },
          )
        : (options.createDirector ?? createLiveKitDirector)({
            ...liveKitCredentials,
            model: config.model,
            ...(config.deadlineMs === undefined ? {} : { deadlineMs: config.deadlineMs }),
            ...(config.responseFormat === undefined
              ? {}
              : { responseFormat: config.responseFormat }),
          })

    return {
      director,
      phases,
      buildInput: (context: SessionDirectorContext): DirectorInput => ({
        scenarioBrief: `${scenarioCopy.setting} Learner role: ${scenarioCopy.learnerRole}`,
        currentPhase: context.phase?.id ?? phases[0]!.id,
        ...(context.phase === undefined ? {} : { exitSignal: context.phase.exitSignal }),
        personas: [
          {
            id: persona.id,
            displayName: personaCopy.displayName,
            role: persona.role,
            stance: personaCopy.goals[0] ?? personaCopy.voice.tone,
          },
        ],
        eligiblePersonas: [persona.id],
        phases: context.phases.map((phase) => phase.id),
        recentTurns: context.messages.slice(-8).map((message) => ({
          role: message.role,
          text: message.content,
        })),
        turnNumber: context.turnNumber,
        maxTurns: context.maxTurns,
      }),
      renderCue: renderTurnStageDirection,
      ...(config.deadlineMs === undefined ? {} : { deadlineMs: config.deadlineMs }),
    }
  }
}

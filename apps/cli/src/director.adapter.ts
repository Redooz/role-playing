import type { DirectorInput, DirectorPort } from '@rp/director'
import type { PersonaSpec } from '@rp/persona-kit'
import { personaVariant, renderTurnStageDirection } from '@rp/persona-kit'
import type { ScenarioVariant } from '@rp/scenario-kit'
import { createLiveKitDirector } from '@rp/pipeline'
import type { SessionDirectorContext } from '@rp/session-core'

/**
 * CLI composition for the async Fast Director (V1 D3).
 *
 * Keeps the prompt-input mapping and the adapter construction out of `main.ts`,
 * which stays a thin wiring root. The Director reads the same scenario and
 * persona data the session uses; it never grades anything.
 */

export interface CliDirectorOptions {
  readonly apiKey: string
  readonly apiSecret: string
  readonly baseUrl: string
  readonly scenario: ScenarioVariant
  readonly personas: readonly PersonaSpec[]
  readonly eligiblePersonaId: string
  readonly locale: string
}

export interface CliDirectorWiring {
  readonly director: DirectorPort
  readonly directorPhases: NonNullable<ScenarioVariant['phases']>
  readonly buildDirectorInput: (context: SessionDirectorContext) => DirectorInput
  readonly renderTurnCue: typeof renderTurnStageDirection
}

/**
 * V1 wires the Director only for a live, single-persona session whose locale
 * variant declares a phase arc. Two-persona routing stays on jev-central until
 * V4, and canned mode never calls a provider.
 */
export function shouldCreateCliDirector(input: {
  readonly personaCount: number
  readonly disabled: boolean
  readonly phases: ScenarioVariant['phases']
}): boolean {
  return input.personaCount === 1 && !input.disabled && (input.phases?.length ?? 0) > 0
}

export function createCliDirector(options: CliDirectorOptions): CliDirectorWiring {
  const phases = options.scenario.phases ?? []
  if (phases.length === 0) {
    throw new Error('the Fast Director needs a scenario with at least one phase')
  }

  const director = createLiveKitDirector({
    apiKey: options.apiKey,
    apiSecret: options.apiSecret,
    baseUrl: options.baseUrl,
  })

  return {
    director,
    directorPhases: phases,
    buildDirectorInput: (context) => ({
      scenarioBrief: `${options.scenario.setting} Learner role: ${options.scenario.learnerRole}`,
      currentPhase: context.phase?.id ?? phases[0]!.id,
      ...(context.phase === undefined ? {} : { exitSignal: context.phase.exitSignal }),
      personas: options.personas.map((persona) => {
        const copy = personaVariant(persona, options.locale)
        return {
          id: persona.id,
          displayName: copy.displayName,
          role: persona.role,
          stance: copy.goals[0] ?? copy.voice.tone,
        }
      }),
      eligiblePersonas: [options.eligiblePersonaId],
      phases: context.phases.map((phase) => phase.id),
      recentTurns: context.messages.slice(-8).map((message) => ({
        role: message.role,
        text: message.content,
      })),
      turnNumber: context.turnNumber,
      maxTurns: context.maxTurns,
    }),
    renderTurnCue: renderTurnStageDirection,
  }
}

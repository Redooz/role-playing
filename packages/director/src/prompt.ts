import type { DirectorInput } from './contracts.js'

/**
 * Compact Director prompt builder (V1 D3).
 *
 * The prompt is a pure function of its input: no clock, no random source, no
 * provider. It asks for one strict JSON object with no chain-of-thought so the
 * background call stays inside its latency budget.
 */
export function buildDirectorPrompt(input: DirectorInput): string {
  const personas = input.personas
    .map((persona) => `${persona.id} (${persona.displayName}, ${persona.role}): ${persona.stance}`)
    .join('\n')
  const turns =
    input.recentTurns.length === 0
      ? '(none yet)'
      : input.recentTurns
          .map((turn) => `${turn.role === 'user' ? 'Learner' : 'Persona'}: ${turn.text}`)
          .join('\n')

  return [
    'You are the Fast Director for a workplace role-play. Decide one thing for the next persona turn.',
    'Return one compact JSON object and nothing else. Do not explain.',
    '',
    'SCENARIO',
    input.scenarioBrief,
    '',
    `PHASE: ${input.currentPhase}`,
    ...(input.exitSignal === undefined ? [] : [`ADVANCE WHEN: ${input.exitSignal}`]),
    `PHASES IN ORDER: ${input.phases.join(' -> ')}`,
    '',
    'PERSONAS',
    personas,
    `ELIGIBLE: ${input.eligiblePersonas.join(', ')}`,
    '',
    'RECENT TURNS',
    turns,
    '',
    `BUDGET: turn ${input.turnNumber} of at most ${input.maxTurns}.`,
    '',
    'OUTPUT (exact keys)',
    '{"speaker":"<eligible id or yield>","nextPhase":"<phase id, optional>","cue":"push_back|probe|clarify|concede|wrap_up|neutral","closure":"none|wrap_up_next|already_closed","cueNote":"<optional, max 60 chars, plain text>"}',
    `EXAMPLE`,
    `{"speaker":"${input.eligiblePersonas[0]}","nextPhase":"${input.phases[Math.min(1, input.phases.length - 1)]}","cue":"push_back","closure":"none","cueNote":"That date is still vague."}`,
    '',
    'RULES',
    `- speaker must be exactly one of: ${input.eligiblePersonas.join(', ')}, or yield. Never use "learner" or "user".`,
    '- Stay on the current phase or move forward in order; never go backwards. Only jump ahead to wrap_up when the outcome is already agreed or both sides are closing.',
    '- Use wrap_up_next when the learner has agreed the outcome and one closing reply is still needed.',
    '- Use already_closed when both sides have already said goodbye and no further turn is needed.',
    '- cueNote is one short plain-text phrase; no Markdown, emoji or newlines.',
    '- Apply genuine resistance for the phase. Do not concede on the first turn.',
  ].join('\n')
}

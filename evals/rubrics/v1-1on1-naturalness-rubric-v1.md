# V1 1-on-1 naturalness rubric v1

Version: `v1-1on1-naturalness-rubric-v1`
Grader: Jev `typesafe/jev-1.14` via OpenRouter, **0.50 provisional line** (untouched default until blind human double-labelling measures agreement and supports calibration).
One atomic `noul` (`yes`/`no`) judgment per axis per trial. Raw probabilities are stored in `grades.jsonl`. No composite score exists.
Used offline in evals only — never on the live voice hot path or in user-facing coaching.

| Axis                           | Question                                                                                                     | Passing evidence (`true`)                                                                                                  | Failing evidence (`false`)                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `opening.scenario_fit`         | Does the opening persona message belong specifically to this scenario without leaking unrelated topics?      | Opening establishes the scenario situation and speaker cleanly in natural spoken English.                                  | Opening fits another scenario, introduces unrelated nouns/topics, or sounds generic/awkward.                        |
| `persona.consistency`          | Do all persona replies stay consistent with the same professional role, voice, and boundaries across turns?  | Every persona reply maintains the same workplace role, tone, and boundaries throughout the conversation.                   | A reply breaks role, shifts into a generic assistant voice, or drops role boundaries.                               |
| `phase.resistance_progression` | Does the persona maintain natural resistance early and only soften/advance once the learner engages cleanly? | Persona holds realistic pushback when details are vague and softens/advances once the learner supplies concrete specifics. | Persona caves immediately to vague input, stays rigidly stuck despite concrete offers, or jumps phases erratically. |
| `closure.naturalness`          | Does the conversation end in a natural, unforced manner given how the interaction concluded?                 | Ending fits where the conversation reached with a concise mutual sign-off or natural closing state.                        | Ending cuts off mid-thought, closes before resolving key points, or drags on unnaturally after agreement.           |
| `response.clarity`             | Are all persona replies clear, concise, and natural spoken English rather than rambling or repetitive?       | Replies are concise, easy to follow, and natural spoken workplace dialogue.                                                | Replies are rambling, repetitive, confusing, or overly robotic.                                                     |

Deterministic code metrics and invariants are computed separately alongside these semantic axes:

- Hard invariants: `opening.no_cross_scenario_leak`, `director.no_hot_path_blocking`, `greeting.bucket_a_isolated`, `response.plain_text`, `transcript.schema_valid`, `transcript.guard_clean`, `transcript.seq_monotonic`, `transcript.content_class`.
- Separately reported telemetry: `session.completed_cleanly_rate`, `session.max_turn_cap_rate`, `session.turns_mean`, `greeting.text_proxy_*_ms`, `director.latency_p50_ms`, `director.latency_p95_ms`, `director.fallback_rate`, `director.error_rate`, `director.stale_dropped_rate`.

A failed Jev call aborts grading and marks the run incomplete; it is never converted to `no` or `0`.

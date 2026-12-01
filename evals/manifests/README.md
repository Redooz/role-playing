# Suite manifests

Pre-registered eval manifests (M0 D3). A manifest is the complete definition of
one evaluation run: which evaluation suite, which tasks, which grader, the
limits, and the gates. The evaluation harness validates it before it executes
anything and refuses an incomplete one, naming every missing field (gate G2). The
manifest hash (`canonicalJson` → SHA-256) is stored with the run.

| File                                | Status       | Purpose                                                                                       |
| ----------------------------------- | ------------ | --------------------------------------------------------------------------------------------- |
| `m0-canned-replay.json`             | schema-valid | Gate G1: two canned rounds over all six synthetic EN/FR tasks (12 trials).                    |
| `m0-incomplete-missing-limits.json` | **invalid**  | Test/doc task: no `limits` section. The harness must reject it. Never run it in CI.           |
| `m2-persona-baseline.json`          | schema-valid | Historical Groq generic baseline. Superseded by `m2-persona-baseline-lk`.                     |
| `m2-persona-scenarios.json`         | schema-valid | Historical Groq capability gate. Superseded by `m2-persona-scenarios-lk`.                     |
| `m2-locale-variants.json`           | schema-valid | Historical Groq locale probe; the Gemma locale probe still needs a run.                       |
| `m2-persona-replay.json`            | schema-valid | M2 regression: canned session replay with the Gemma prompt pack, byte-identical.              |
| `m2-persona-baseline-or.json`       | schema-valid | Retired OpenRouter safeguard generic baseline.                                                |
| `m2-persona-scenarios-or.json`      | schema-valid | Retired OpenRouter safeguard capability probe.                                                |
| `m2-locale-baseline-or.json`        | schema-valid | Retired OpenRouter safeguard generic locale baseline.                                         |
| `m2-locale-variants-or.json`        | schema-valid | Retired OpenRouter safeguard locale probe; rejected on clarity and locale MDE.                |
| `m2-persona-baseline-lk.json`       | schema-valid | Default LiveKit Gemma generic baseline.                                                       |
| `m2-persona-scenarios-lk.json`      | schema-valid | Default LiveKit Gemma capability run with the `gemma` prompt pack; semantic gate provisional. |
| `v1-1on1-naturalness-en.json`       | schema-valid | V1-D4 English 1-on-1 diagnostic over 2 simulated B2 profiles with async Director and Jev.     |

The `grader.kind` field states which of the three grader types produced the
scores: `code`, `system-one-model`, or `human`. M0 uses `code` only. A
`system-one-model` grader must also name its pinned model.

A session manifest may register `prompt.style`: `harmony` (the pinned Groq
persona style) or `gemma` (the LiveKit Gemma probe). The manifest's
`prompt.version` must name the template that belongs to that style:
`m2-prompt-v1` or `m2-prompt-gemma-v1`. The Gemma pack is a different prompt
contract, not a wording variant of the Harmony prompt.

Every manifest also declares `run.purpose`:

- `capability` — what can the agent do well? The target must show a real
  improvement and `minimumDetectableEffect` must be above `0`; new behaviour
  enters here.
- `regression` — does the agent still handle every task it used to? The primary
  axis is held at the baseline and `minimumDetectableEffect` must be `0`;
  every axis is a non-regression gate.
- `diagnostic` — explore multi-turn behaviour and measure unbaselined metrics
  (for example `v1-1on1-naturalness-en.json`); guardrails record values
  alongside hard invariants without promoting a capability claim.

`m0-canned-replay` is a regression eval: it protects deterministic replay.

`m0-canned-replay.json` pre-registers baseline readings for the harness axes
(`replay.deterministic_rate`, transcript schema/content-class rates, guard
violations and failure rate) because M0 has no feature behaviour to improve yet:
the gate is that the harness reproduces itself. Its target and guardrails refer
only to deterministic counts computed in code; grading stays an injected port so
the Jev grader can replace the M0 code grader later.

Register a new manifest for every behaviour-affecting change. Do not edit an
existing manifest to make a run pass: fix the feature, or write a new
pre-registration and record the decision in `evals/decisions.md`.

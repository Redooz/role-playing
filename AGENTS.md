# AGENTS.md

## What this project is

A voice role-play platform for practising workplace English and French. Several
AI characters talk with one user in real time. Every change that affects
behaviour must be checked by evals before it is accepted.

**M0** (eval foundation), **M0.1** (self-hosted Langfuse review layer), **M1**
(single-agent text), **M2** (personas and scenarios), **M3a** (routing replay),
**M3b** (multi-agent text), **M3c** (two-sided data and routing tournament) and
**M3d** (routing contract repair) are complete. **M3e** (natural conversation and
semantic routing) is the current milestone; D0 is docs and state sync.

M3a added offline routing contracts, a 120-task labelled routing suite, exact
replay and a four-arm comparison; no arm was adopted there. M3b added the pure
turn arbiter, a two-persona text driver and the `det-persona` control arm; its
capability target was not met. M3c added the two-sided `m3b-v2` suite; its
speak-required MDE was not met in either language. M3d repaired the ownership
contract and compared `jev-central` and `jev-persona` on the frozen holdout: no
arm passed the both-language rule. English live two-persona text sessions were
then wired to `jev-central` under the owner's narrowed English scope, but that
wiring is **on trial, not adopted**: the both-language gate failed, and the
pre-registered fresh-context English confirmation run has not happened. French,
single-persona and canned sessions stay on `det-persona`.

The default persona model is LiveKit Gemma `google/gemma-4-31b-it`; semantic
grading needs OpenRouter, and the Gemma live gate needs
`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`. There is no audio path yet. Do not invent
commands, folders or build steps that do not exist.

## Start with the plan

- Read `docs/plans/architecture-plan-v5.md` and the current milestone plan
  before changing behaviour. `docs/` is git-ignored on purpose; never add it
  back to git.
- The source of truth is Notion under the page **Role-Playing**:
  - Architecture Plan v5 — `40383d257ddf81d183c7c74e2806749a`
  - M0 Plan: Eval Foundation — `40383d257ddf818eb796e4761f285209`
  - M0.1 Plan: Langfuse Review Layer — `41183d257ddf81bc9c41e6464a643407`
  - M1 Plan: Single-Agent Text — `41183d257ddf81ba8e0ffccae64d3e0e`
  - M2 Plan: Personas and Scenarios — `41283d257ddf8186a092fdf50b9bae4b`
  - M3a Plan: Routing Replay — `41383d25-7ddf-8140-9066-f73406f10a77`
  - M3b Plan: Multi-Agent Text — `41583d257ddf811ca1f4d547d9e45968`
  - M3c Plan: Two-Sided Data and Routing Tournament — `41883d25-7ddf-81b4-8726-eb9855658379`
  - M3d Plan: Routing Contract Repair and Jev Arm Comparison — `42283d25-7ddf-811f-909f-d96e21494c30`
  - M3e Plan: Natural Conversation and Semantic Routing — `42783d25-7ddf-8173-af2e-dbba5bfaa9fd`
- Local plan copies live in `docs/plans/`. Refresh one with
  `ntn pages get <page-id> > docs/plans/<file>.md`; search with
  `ntn api /v1/search -d '{"query":"..."}'`.
- There are no MCP servers configured. Do not add any. Never put a token in a
  file, log or shell history; `ntn` uses its login session.
- The one pinned skill is `.agents/skills/typesafe-ai/SKILL.md` (hash in
  `skills-lock.json`); use it for Jev question design.

## Commands

```sh
npm install
npm run lint             # ESLint
npm run format:check     # Prettier; `npm run format` writes
npm run typecheck        # tsc -b; same command as `npm run build`
npm run test:unit        # fast suite, the PR gate (alias: npm test)
npm run test:bench       # wall-time measurements, never the PR gate
# LATENCY_PROVIDER=groq|openrouter|livekit, LATENCY_MODEL=<id>
LATENCY_PROVIDER=livekit LATENCY_MODEL=google/gemma-4-31b-it npm run test:bench -- tools/agent-harness-bench/src/session-latency.bench.spec.ts
RUN_M3A_TIMING=1 npm run test:bench -- tools/routing-bench/src/routing-timing.bench.spec.ts
RUN_M3A_COMPARISON=1 node --env-file-if-exists=.env tools/routing-bench/src/compare.ts
npm run mutation         # Stryker + per-package floor check; not a PR gate

# One test file or one package
npx vitest run --project unit packages/session-core/src/driver.spec.ts
npx vitest run --project unit packages/session-core

# Text session CLI; canned mode needs no key
npm run chat -- --provider canned
npm run chat -- --provider live --lang fr --persona manager --scenario request-deadline-extension
npm run chat -- --provider canned --locale en-GB   # locale variant probe
npm run chat -- --provider canned --personas manager,peer --scenario standup-scope-change
npm run chat -- --provider live --personas manager,peer --scenario standup-scope-change   # English auto -> jev-central when OPENROUTER_API_KEY is set
npm run chat -- --provider live --personas manager,peer --scenario standup-scope-change --routing det-persona   # force the incumbent
npm run eval:m3b-shadow   # eval-only shadow records + summary; no adoption
npm run bench:m3b-timing  # reducer timing spike; not the PR gate
npm run eval:m3d-cal-en   # M3d calibration-only Jev comparison, English
npm run eval:m3d-cal-fr   # M3d calibration-only Jev comparison, French
npm run eval:m3d-d4       # M3d pre-registered holdout comparison; no adoption

npm run validate:tasks   # task/golden validator (gate G3)
npm run label:export -- --lang en --run evals/results/m2-persona-scenarios-lk --run evals/results/m2-persona-baseline-lk
npm run eval -- run --manifest evals/manifests/m0-canned-replay.json
npm run eval -- run --manifest evals/manifests/m2-persona-replay-v2.json
npm run eval -- run --manifest evals/manifests/m2-persona-baseline-lk-v4.json   # pre-registered generic baseline; accepted baseline is -lk-v3
npm run eval -- run --manifest evals/manifests/m2-persona-scenarios-lk-v5.json  # accepted Gemma capability
npm run eval -- run --manifest evals/manifests/m2-persona-baseline.json      # historical Groq baseline
npm run eval -- run --manifest evals/manifests/m2-persona-scenarios.json     # historical Groq capability
npm run eval -- run --manifest evals/manifests/m2-locale-variants.json       # historical Groq locale probe
npm run eval -- run --manifest evals/manifests/m3b-baseline-en-r3.json        # historical one-sided baseline, English
npm run eval -- run --manifest evals/manifests/m3b-det-persona-en-r3.json     # historical one-sided det-persona capability, English
npm run eval -- run --manifest evals/manifests/m3b-baseline-fr-r3.json        # historical one-sided baseline, French
npm run eval -- run --manifest evals/manifests/m3b-det-persona-fr-r3.json     # historical one-sided det-persona capability, French
npm run eval -- run --manifest evals/manifests/m3b-v2-baseline-en-r3.json     # two-sided baseline, English
npm run eval -- run --manifest evals/manifests/m3b-v2-det-persona-en-r3.json  # two-sided det-persona capability, English
npm run eval -- run --manifest evals/manifests/m3b-v2-baseline-fr-r3.json     # two-sided baseline, French
npm run eval -- run --manifest evals/manifests/m3b-v2-det-persona-fr-r3.json  # two-sided det-persona capability, French
npm run eval -- compare --baseline evals/baselines/m0-canned-replay.json --run <run-dir>
npm run eval -- export-run --run <run-dir>        # re-export a finished run; --no-scores for blind labels

# Self-hosted Langfuse review layer (M0.1)
npm run langfuse:deploy   # copy infra/langfuse to the Docker host, start, sync keys
npm run langfuse:health
npm run langfuse:tunnel   # forward localhost:3000 to the Docker host
npm run langfuse:verify   # check an exported run against the Langfuse API
npm run langfuse:down
```

CI runs `lint -> format:check -> typecheck -> test:unit`, plus separate task
validator and Jev-canary jobs. The canary is skipped when
`OPENROUTER_API_KEY` is absent.

## Repository map

- `packages/shared` — clock, seeded RNG, canonical JSON, transcript sink, BCP 47
  locale helpers and the pure plain-text speech filter.
- `packages/session-core` — event/grant/transcript schemas, runtime guards, the
  `SessionDriver` port with greeting/locale support, and append-only session-log
  codec. This is the product seam; keep it transport- and provider-agnostic.
- `packages/scenario-kit` — versioned `ScenarioSpec`/`ScriptedUserSpec` data with
  `en`, `fr`, `en-GB` and `fr-CA` variants.
- `packages/persona-kit` — versioned `PersonaSpec` data, three personas with
  localized variants, and the pure two-bucket prompt builder.
- `packages/pipeline` — model adapters implementing `TextModelPort`: LiveKit
  Inference (Gemma default), Groq persona streaming (historical), OpenRouter,
  and the streaming plain-text decorator. Base URLs are constructor options;
  the composition roots read `GROQ_BASE_URL`, `OPENROUTER_BASE_URL` and
  `LIVEKIT_INFERENCE_URL` from the environment.
- `packages/routing-policy` — M3a offline routing contracts, deterministic
  arms, central-answer validation and decision assembly, plus the M3d
  ownership-first move contract and the live `det-persona` policy. Pure
  functions, no provider imports.
- `packages/turn-arbiter` — M3b pure reducer for request windows, grants,
  ranking, expiry, interjection, partials, the recovery matrix and the streak
  cap. It has no clock, RNG, provider or session import.
- `packages/eval-harness` — task workflow, Jev axial grader, replay and live
  session runners, routing replay/comparison and matrix aggregation, M3d
  calibration/holdout assembly, the Jev live routing policy, shadow records,
  the turn-taking code grader, `pass^k`, verdicts, budgets, and the observation
  plan/grade sidecar.
- `tools/eval-harness-cli` — eval run/compare/validate/export CLI. It builds the
  live provider (Groq, OpenRouter or LiveKit Inference) and Jev grader from the
  environment. The only place that imports Langfuse or OpenTelemetry is
  `src/adapters/langfuse.adapter.ts`.
- `tools/annotation-kit` — context-free double-annotation kit for Langfuse
  queues: the M2 persona scripts (`build-bundle.mjs`, `annotate.mjs`,
  `analyze-agreement.mjs`) and their M3a `routing-*` variants. Keep scores,
  model names and candidate/baseline labels out of annotator bundles; the
  trace→run manifest stays operator-only.
- `apps/cli` — composition root for the line CLI. `main.ts` reads env, selects
  one persona or a two-persona set, scenario and locale, builds one prompt and
  model per persona, and starts the driver; `routing-policy.adapter.ts` wires
  English live two-persona sessions to `jev-central` on trial and everything
  else to `det-persona`; `cli-main.ts` is the REPL, prints
  `[manager]`/`[peer]` labels in multi-persona mode, and holds no session state.
- `evals/` — manifests, tasks, golden labels, rubrics, schemas, baselines and
  `decisions.md`; `results/` is git-ignored except the curated `index.md`, and
  analysis notes live in Notion rather than `evals/analysis/`.
- `tools/agent-harness-bench` — overhead and latency benches (`*.bench.spec.ts`).
- `tools/routing-bench` — M3a routing timing/comparison benches, the M3b timing
  and shadow scripts, and the M3d calibration/holdout scripts; outside the PR
  gate and never a UI.
- `infra/langfuse` — pinned self-hosted Langfuse stack; the server `.env` stays
  on the Docker host.
- `infra/livekit-soak` — isolated LiveKit compatibility spike. It imports nothing
  from the session or eval code; keep it that way.

`apps/api`, `apps/web`, `apps/orchestrator` and `packages/feedback-worker` are
intentional `.gitkeep` placeholders. Do not fill them with speculative code.

## Non-obvious mechanics

- Node 26 strips types, so `npm run chat` and `npm run eval` run `.ts` source
  directly; no build is required. Relative imports still use `.js` specifiers
  under `module: nodenext` even though the files are `.ts`. `erasableSyntaxOnly`
  is on, so `enum`, `namespace` and parameter properties are compile errors. New
  entrypoints must register the same `.js` → `.ts` resolve hook as
  `apps/cli/src/cli.ts` and `tools/eval-harness-cli/src/cli.ts`.
- The built packages export `./src/index.ts`. `dist/` is tsc output, not what the
  scripts or workspace imports use.
- Tests sit next to the file under test and end in `.spec.ts`; there is no
  `test/` folder. `*.bench.spec.ts` files run only in the `bench` project.
- `.env` is loaded only by npm scripts via `--env-file-if-exists=.env`. Do not
  add a dotenv dependency. Unit tests inject `fetch`; they must not need live
  keys.
- Prompt text is versioned in `packages/persona-kit/src/prompt/version.ts`. Any
  wording or ordering change needs a version bump because it feeds `promptHash`
  and the canned request hash. A session manifest names the `harmony` or `gemma`
  family and the matching template version.
- `evals/schemas/*.json` are generated from Zod, never hand-edited. Regenerate
  after changing `packages/eval-harness/src/tasks/schema.ts`:
  `UPDATE_SCHEMAS=1 npx vitest run packages/eval-harness/src/tasks/schema.spec.ts`
  then `npx prettier --write evals/schemas`.
- The task layout and validation contract is `evals/tasks/README.md`; a breaking
  major bump of the shared event/transcript schema also needs an entry in
  `evals/tasks/MIGRATIONS.md` (additive minor bumps do not).
  `evals/manifests/m0-incomplete-missing-limits.json` is intentionally invalid
  (it has no `limits`): never "fix" it or run it.
- CI workflows that hold secrets pin third-party actions to a full commit SHA
  and must leave a clean worktree; `opencode-review.yml` also checks out with
  `persist-credentials: false`. Match that pattern when adding a workflow.
- The eval CLI refuses to overwrite `evals/results/<runId>/`; pass
  `--results-root <dir>` to keep a second run of the same manifest. `runId` is
  the manifest's suite id, not a unique run id.
- For new app actions, Architecture Plan §1.5 requires
  `domain/{ports,usecases}` plus `adapters/{inbound,outbound}`, an optional
  `mappers/` folder, and one composition root. Never add `services/`,
  `features/`, `application/`, or `*.service.ts`. Libraries expose plain
  functions and ports, not controllers or handlers.

## Eval vocabulary

Use these words. Do not substitute fixture, repetition, scorer, or trace.

- **Evaluation suite** — related tasks measured by one manifest, for example
  `m0-canned-replay`.
- **Task** — one test with inputs and success criteria under `evals/tasks/`.
- **Trial** — one attempt at one task. **Round** — one pass over every task;
  `rounds × tasks = trials`.
- **Evaluation harness** — `packages/eval-harness` plus
  `tools/eval-harness-cli`; the **agent harness** is the session engine, its
  tools and its transport.
- **Capability eval** — new behaviour; its target must show a positive minimum
  detectable effect. **Regression eval** — existing behaviour; every axis is a
  non-regression gate.
- **Grader** — `code` (deterministic counts/invariants),
  `system-one-model` (Jev's calibrated probability), or `human` (reference
  labels). The three are not interchangeable.
- **Transcript** — the complete trial record with a content class. **Outcome** —
  the environment state after a trial.

## Rules that are easy to get wrong

- **Evals decide.** If an eval regresses, fix the feature. Never lower a
  threshold, widen a gate, or edit a manifest/baseline to make a change pass.
- **Name the purpose.** New behaviour needs a capability eval; existing behaviour
  needs a regression eval. One does not prove the other.
- **No composite score.** Report each axis and guardrail separately; never average
  them into one number.
- **Each trial starts clean.** Per-trial clock, RNG stream, provider instance,
  task copy and environment snapshot; dispose in `finally`. A failed trial must
  not change the next one.
- **Models grade, code decides.** Counting, maths, dates and hard limits stay in
  normal code. Ask Jev only yes/no or graded questions, and store the raw answer
  and probability, not just the label.
- **Ownership is deterministic public data.** Scenario ownership keywords and
  objectives enter routing state from `ScenarioSpec`; Jev may only judge whether
  the learner's words match those declarations. Never let a model invent an
  owner or answer a broad "should this persona speak?" question.
- **An LLM annotation pass is not human ground truth.** The annotation-kit
  passes were run with OpenCode, not a System One model. They prefill and triage
  only. Only blind human double-labelling can make a semantic gate `stable`;
  LLM labels keep it provisional.
- **A failed model call is not a "no".** Mark the run incomplete; never turn an
  error into a pass or zero.
- **One writer at a time.** Only the character holding the current turn may
  produce output; late output from an old turn is dropped.
- **No secret in the repo.** Keys stay in the environment or the git-ignored
  `.env`. Never put them in files, logs or transcripts. The Langfuse server
  `.env` stays on the Docker host.
- **No raw audio by default.** Saving audio needs explicit opt-in from the user.
- **Langfuse observes; code decides.** It never replaces the manifest, verdict,
  baselines, Jev client or golden files. There is no custom transcript viewer,
  grade table, comparison dashboard or results web UI.
- **Export never changes a verdict.** Export is opt-in (`LANGFUSE_ENABLED=true`)
  and runs after `result.json`, transcripts and `grades.jsonl` are written.
  `--require-export` exits 3 after artifacts; self-hosted only, never Cloud.
- **Fixed models.** Persona replies use LiveKit Inference
  `google/gemma-4-31b-it` with the `gemma` prompt family and stream as plain
  text; do not use JSON mode for speech. `apps/cli/src/main.ts` and the accepted
  `*-lk` baselines are the executable truth here; some adapter comments still
  describe Groq as the product path and are stale. Groq `openai/gpt-oss-20b` is
  the historical pinned path: its manifests and results stay as reference but no
  longer drive the product default. Semantic grading uses Jev pinned to
  `typesafe/jev-1.14` (never `jev-latest`) through OpenRouter; a ChatGPT
  subscription cannot be used at runtime. The async reviewer
  (`anthropic/claude-haiku-5.5`) and live STT
  (`Azure MAI-Transcribe-2-Streaming`) are plan-level choices, not code yet.
  `openrouter/openai/gpt-oss-safeguard-20b` is a retired probe. The `gemma`
  semantic gate is provisional on agent labels by project choice; only blind
  human double-labelling could make it `stable`.
- **Separate English and French data.** Passing in one language does not count
  for the other. English is the product language; French routing stays on
  `det-persona` and has no adopted policy. Report French separately; English
  evidence does not transfer. Audio work does not start before M5.
- **Locale is not a language.** Keep `lang: 'en' | 'fr'` for routing, task paths
  and Jev. `locale` is a canonical BCP 47 tag (`en`, `fr`, `en-GB`, `fr-CA`); use
  `en-GB`, never `en-UK`. A missing locale variant is a hard error, never a
  fallback.
- **Plain text is enforced, not requested.** Wrap every persona model with
  `createPersonaTextModel`. The prompt asks for plain text, the streaming hook
  removes Markdown and emoji, and the `response.plain_text` invariant proves it.
  Empty-after-filtering is a policy violation, not an outage and not a pass.
- **Current code is two-speaker text.** M3b supports two personas in one text
  session (`manager` and `peer`) with one grant at a time. English live
  two-persona sessions are wired to `jev-central` **on trial, not adopted**: the
  M3d both-language gate failed, and the pre-registered fresh-context English
  confirmation run is still pending. French, single-persona and canned sessions
  stay on `det-persona`, and `--routing det-persona` forces the incumbent. Do not
  add a third speaker, audio, extraction or production routing before the
  relevant milestone. The client persona can still run single-persona.
- **M3b and M3d evidence is a finding, not an adoption.** M3b's English
  capability target regressed and the French target stayed below the MDE. M3d's
  both-language rule adopted no arm. The English-only `jev-central` wiring is on
  trial, not adopted, until the pre-registered fresh-context confirmation passes.
  Report those results; do not rerun until a favourable result appears, lower an
  MDE, or promote a shadow arm.

## Trial isolation: current state

Covered by tests: per-trial clock, RNG stream, provider instance, task copy and
environment snapshot; wall-clock timeout and cancellation (`withTrialTimeout`);
a bounded stop grace window; `dispose()` in `finally` on success, failure and
timeout; interleaved-trial identity and teardown.

Still gaps — do not claim full isolation until each has a reset path covered by
a test: a process/worker/container boundary; external database reset and
seeding; a per-trial filesystem workspace and temp cleanup; network mocks and
module-cache reset; live-provider teardown against a real provider (the socket
test uses a local server, and Groq/OpenRouter use injected `fetch`).

## Mutation and eval artifacts

- `npm run mutation` scores the behaviour-bearing files listed in
  `stryker.config.json` (session-core, pipeline, persona-kit prompt/lookup,
  scenario-kit lookup/helpers, routing-policy, turn-arbiter, shared
  locale/plain-text, apps/cli, `packages/eval-harness` and every `tools/*/src`
  module except the direct-execution entrypoints), then checks each package
  against `evals/baselines/m1-mutation.json`. `packages/eval-harness` brings the
  turn-taking code grader into the gate; the annotation kit's `.mjs` scripts stay
  out except `routing-labels.mjs`, which has a unit spec. Test-only
  `*.fixtures.ts` modules are outside the scope. The seven direct-execution
  entrypoints listed in `stryker.config.json` stay out of `mutate`: they run in a
  separate Node process, so per-test coverage cannot see them. The exclusion and
  its revisit condition are recorded in `evals/decisions.md`; remove an exclusion
  when an entrypoint becomes coverable. The `turn-arbiter` reducer itself **is**
  scored. The global break threshold is 95. Timed-out mutants count as killed;
  runtime/compile errors are excluded. Never lower the floor or hand-edit the
  baseline. Record a new baseline only with `npm run mutation:record` after a
  clean `npm run mutation`; a package with mutants but no recorded floor fails
  the gate.
- A run writes `manifest.json`, `manifest.sha256`, `result.json`, `transcripts/`,
  `grades.jsonl` and `langfuse.json`. `grades.jsonl` is the raw per-trial grade
  copy; `export-run` re-exports a finished run without re-running the model.
- `evals/results/` is git-ignored except the curated `index.md`. Promote an
  accepted run by copying its `result.json` into `evals/baselines/<suite>.json`
  and running Prettier. Record the decision in `evals/decisions.md` and the run
  index. Decisions are append-only: a changed decision gets a new row pointing at
  the run that overturned it.
- Langfuse runs on a Docker host over SSH (default alias `mac`, override with
  `LANGFUSE_SSH_HOST`). `langfuse:deploy` writes client keys to the git-ignored
  root `.env` and leaves `LANGFUSE_ENABLED=false`.

## Working style

- **Always work on a feature branch, never `main`.** Use
  `<type>/<short-slug>` with `feat/`, `fix/`, `refactor/`, `docs/`, `chore/` or
  `ci/`. Open it before the first edit, keep one concern per branch, and leave
  merging to the user once CI is green. If a change lands on `main` by mistake,
  move it to a branch and reset `main`; do not build on it.
- Keep changes small and tied to one milestone.
- **Give each module one job, and let a new job become a new module.** Before
  appending to a large file, ask whether the addition changes the file's
  responsibility; if you cannot describe that responsibility in one sentence
  without listing separate concerns, the addition belongs in a sibling module
  with its own `<module>.spec.ts`. Split by responsibility, not by layer:
  `utils`, `types` or `handlers` dumps are not splits. A file past 300
  non-comment lines is a prompt to look for the second job; 450 is the
  `max-lines` stop in the behaviour-bearing packages the mutation floor covers.
  If you reach for `eslint-disable`, split instead.
- **A coordinator only coordinates.** A function that sequences a feature reads
  as a list of named steps: gather the input, call one function per rule, pass
  the result on. It does not also implement a step. If its body contains a loop
  that applies a rule, an inline parse, or a branch that computes an outcome,
  that body moves into a named function in the module that owns the rule. Keep
  the coordinator small enough to read in one screen: if it grows past the
  modules it coordinates, a step is still inlined. Reference:
  `checkCompositions` in `packages/eval-harness/src/tasks/composition.ts` groups
  the tree and calls `checkPair`; `checkPair` parses the file, then calls one
  function per rule.
- Reviewers: a diff whose bulk appends to one existing file usually added a job
  that deserved a module. Ask for the split before approving. When a function
  sequences a feature, ask where its coordinator is and whether every step has a
  name; a coordinator that also implements a rule is two jobs in one body.
- **The agent never merges.** On M3e, use one stacked PR per deliverable
  (`feat/m3e-d<N>-<slug>`, via the `gh stack` extension), one automated review,
  then stop for explicit user approval before the next layer. Do not close or
  reopen a PR to get another review. Do not run `gh stack merge` or
  `gh pr merge`; the user merges every layer and the final stack. Approval starts
  the next layer only and is not merge permission. Silence is not approval. Put
  `AGENTS.md` changes in D1 or D7 so review rules stay stable.
- The `opencode review` workflow reviews a PR against `AGENTS.md` from the base
  branch, so a PR cannot relax its own review rules; changes to this file take
  effect after merge.
- When the plan and the code disagree, trust the code, then update the plan in
  Notion.

### Delegation and review findings

- **Delegate execution, not judgement.** Send a long, mechanical layer to one
  subagent at a time, in this worktree, on that layer's branch. Metric names,
  gate design, dataset class design and decision records stay in the main
  session. The stack is serial; parallel layers produce conflicts, not speed.
- **Brief and report.** Each subagent gets a brief outside the repo
  (`/tmp/opencode/<layer>-brief.md`) with the base SHA, the files it may and may
  not touch, the commands that prove the work, and the prohibitions: no live
  provider call, no `gh` command, no merge, and no change to a threshold,
  baseline, recorded manifest or golden file. It writes a report file and
  returns a short summary plus the path.
- **Validate before you fix.** A read-only subagent reads each review finding,
  reproduces the claim with the real command, and returns `valid`, `partly` or
  `invalid`, with `file:line` evidence and the smallest fix consistent with this
  file. It never edits.
- **The validator does not implement its own finding.** Hand the validated list
  to a different context, or implement it in the main session. A context that
  both proposes and implements defends its own work.
- **Answer an invalid finding with evidence on the PR.** Never lower a gate, a
  threshold or a baseline to satisfy a finding.
- **The main session owns the stack.** Branch creation, `gh stack sync` and
  `gh stack submit`, PR titles and bodies, PR comments, `evals/decisions.md` and
  the run index stay here. A subagent commits only.
- **A subagent's verdict is evidence, not truth.** Read the cited lines before
  acting on them.

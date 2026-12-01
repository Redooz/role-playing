/**
 * Simulated-time evaluation harness (M0 D3/D6).
 *
 * Public surface: manifest validation and hashing, the pure verdict function,
 * the provider port with its canned implementation, the deterministic replay
 * path, the result schema, baseline comparison and the run executor.
 *
 * Grading is an injected port (`Grader`) so the Jev client can plug in later
 * without changing the harness, verdict or artifact shape.
 */

export * from './manifest.js'
export * from './verdict.js'
export * from './canned-provider.js'
export * from './composition-guard.js'
export * from './text-model.adapter.js'
export * from './replay.js'
export * from './session-runner.js'
export * from './speech.js'
export * from './v1-invariants.js'
export * from './pass-k.js'
export * from './trial.js'
export * from './grader.js'
export * from './results.js'
export * from './compare.js'
export * from './runner.js'
export * from './routing.js'
export * from './shadow.js'
export * from './turn-taking.js'
export * from './m3b-budgets.js'
export * from './routing-matrix.js'
export * from './routing-comparison.js'
export * from './calibration-contexts.js'
export * from './routing-families.js'
export * from './jev-live-policy.js'

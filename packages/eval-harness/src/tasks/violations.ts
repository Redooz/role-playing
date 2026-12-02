export type ViolationCode =
  | 'EVALS_DIR_MISSING'
  | 'UNREADABLE_DIRECTORY'
  | 'UNREADABLE_FILE'
  | 'INVALID_JSON'
  | 'INVALID_LAYOUT'
  | 'SCHEMA_VIOLATION'
  | 'MISSING_PROVENANCE'
  | 'MISSING_CONSENT_SCOPE'
  | 'MISSING_ANNOTATION_VERSIONS'
  | 'LANG_PATH_MISMATCH'
  | 'LOCALE_PATH_MISMATCH'
  | 'DUPLICATE_ID'
  | 'SPLIT_LEAKAGE'
  | 'GOLDEN_AGREEMENT_MISSING'
  | 'GOLDEN_TASK_MISSING'
  | 'GOLDEN_TASK_SPLIT_MISMATCH'
  | 'GOLDEN_LOCALE_MISMATCH'
  | 'SESSION_REFERENCE_MISSING'
  | 'SESSION_VERSION_MISMATCH'
  | 'SESSION_LOCALE_MISSING'
  | 'SESSION_PERSONA_MISMATCH'
  | 'ROUTING_PERSONA_UNKNOWN'
  | 'ROUTING_LABEL_INVALID'
  | 'ROUTING_LABEL_MISSING'
  | 'SPEAKER_LABEL_INVALID'
  | 'COMPOSITION_MISSING'
  | 'INVALID_COMPOSITION'
  | 'COMPOSITION_MISMATCH'
  | 'COMPOSITION_ONE_SIDED'
  | 'COMPOSITION_FAMILY'
  | 'COMPOSITION_DISTRACTOR'

export interface TaskViolation {
  path: string
  code: ViolationCode
  message: string
}

export function formatViolation(violation: TaskViolation): string {
  return `${violation.path}: [${violation.code}] ${violation.message}`
}

export function renderFieldPath(path: readonly PropertyKey[]): string {
  let rendered = ''
  for (const segment of path) {
    if (typeof segment === 'number') {
      rendered += `[${segment}]`
    } else if (rendered === '') {
      rendered = String(segment)
    } else {
      rendered += `.${String(segment)}`
    }
  }
  return rendered === '' ? '<root>' : rendered
}

export function pushSchemaViolations(
  violations: TaskViolation[],
  path: string,
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): void {
  for (const issue of issues) {
    const field = renderFieldPath(issue.path)
    violations.push({
      path,
      code: 'SCHEMA_VIOLATION',
      message: `${field}: ${issue.message}`,
    })
  }
}

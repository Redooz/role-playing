import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { noCommentsPlugin } from './scripts/eslint-no-comments.mjs'

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
      '**/.stryker-tmp/**',
      'evals/results/**',
      'evals/.cache/**',
      'docs/**',
      '.agents/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    plugins: {
      'no-comments': noCommentsPlugin,
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-comments/no-comments': [
        'error',
        { ratchetPath: 'scripts/comment-ratchet.json', rootDir: import.meta.dirname },
      ],
    },
  },
  {
    files: [
      'packages/shared/src/**/*.ts',
      'packages/session-core/src/**/*.ts',
      'packages/pipeline/src/**/*.ts',
      'packages/persona-kit/src/**/*.ts',
      'packages/scenario-kit/src/**/*.ts',
      'packages/routing-policy/src/**/*.ts',
      'packages/turn-arbiter/src/**/*.ts',
      'packages/eval-harness/src/**/*.ts',
      'apps/cli/src/**/*.ts',
      'tools/*/src/**/*.ts',
    ],
    ignores: ['**/*.spec.ts'],
    rules: {
      'max-lines': ['error', { max: 450, skipBlankLines: true, skipComments: true }],
    },
  },
  prettier,
)

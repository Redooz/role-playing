import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['{apps,packages,tools,scripts}/**/*.spec.ts'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/*.bench.spec.ts'],
        },
      },
      {
        test: {
          name: 'bench',
          environment: 'node',
          include: ['{apps,packages,tools}/**/*.bench.spec.ts'],
          exclude: ['**/node_modules/**', '**/dist/**'],
        },
      },
    ],
  },
})

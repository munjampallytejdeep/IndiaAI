import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    maxWorkers: 4,
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        test: {
          name: 'integration', include: ['tests/integration/**/*.test.ts'], globalSetup: ['tests/setup.ts'],
          testTimeout: 20_000, hookTimeout: 30_000,
        },
      },
    ],
  },
});
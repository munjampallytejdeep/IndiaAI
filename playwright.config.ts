import { config } from 'dotenv';
import { defineConfig } from '@playwright/test';

config({ quiet: true });

/** Runs the production build with the scripted model against the test database. Run `npm run build` first. */
export const serverEnv = (port: number): Record<string, string> => ({
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
  PORT: String(port),
  APP_ORIGIN: `http://localhost:${port}`,
  MCP_URL: `http://localhost:${port}/mcp`,
  APP_SECRET: 'e2e-only-secret-e2e-only-secret-e2e',
  GENIE_PROVIDER: 'scripted',
  EVAL_TOKEN_ENABLED: 'true',
  RUN_WORKER: 'true',
  LOG_LEVEL: 'warn',
});

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // Each page starts a 3D scene; more than three at once starves one laptop GPU.
  workers: 3,
  timeout: 50_000,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3100',
    // PLAYWRIGHT_CHANNEL=chromium uses the bundled browser, as in CI.
    channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chromium'),
    actionTimeout: 8_000,
    // Still pictures by default. The guide and map tests turn animation on.
    contextOptions: { reducedMotion: 'reduce' },
    screenshot: 'only-on-failure',
  },
  webServer: { command: 'node apps/server/dist/index.js', url: 'http://localhost:3100/readyz', env: serverEnv(3100), reuseExistingServer: false },
});

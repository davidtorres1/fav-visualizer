import { defineConfig } from '@playwright/test';
import { API_ORIGIN, REPO_DIR, WEB_ORIGIN, WEB_PORT } from './environment.ts';

// The full loop with a real browser (TD §8 "End to end"). Run with
// `pnpm --filter @fav/e2e e2e`; add `--headed` to watch it. It needs the
// database of docker-compose.yml, and once `playwright install chromium`.
export default defineConfig({
  testMatch: '*.spec.ts',
  globalSetup: './build-extension.ts',
  // They share one database.
  workers: 1,
  timeout: 90_000,
  // Longer than the wait before the extension sends or applies a change.
  expect: { timeout: 20_000 },
  forbidOnly: process.env.CI !== undefined,
  reporter: 'list',
  use: { baseURL: WEB_ORIGIN, trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'node start-api.ts',
      url: `${API_ORIGIN}/healthz`,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      command: `pnpm --filter @fav/web exec vite --port ${WEB_PORT}`,
      cwd: REPO_DIR,
      url: WEB_ORIGIN,
      env: { API_ORIGIN },
    },
  ],
});

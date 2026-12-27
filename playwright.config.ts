import { defineConfig } from '@playwright/test';

/**
 * Playwright E2E configuration for Kinetic Lyrics (lyricvibe-v2).
 *
 * Tests load the built unpacked extension from `dist/` (run `npm run build` or `npm run test:e2e`)
 * inside Playwright's bundled Chromium using the new headless mode (`channel: 'chromium'`, which
 * supports MV3 extensions). The fixture server on 127.0.0.1:4173 is started automatically.
 */
export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  timeout: 75_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node tests/fixtures/server.mjs',
    url: 'http://127.0.0.1:4173/player.html',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});

import { defineConfig, devices } from '@playwright/test';

/**
 * Browser verification required by issue #1: "Hover, click, keyboard and
 * phone-width behaviour are verified in a browser (Playwright), with a
 * screenshot of each."
 *
 *   pnpm build:site && pnpm test:e2e
 *
 * The web server serves dist/ exactly as GitHub Pages serves it. PORT lets a
 * second checkout (or a second board worker) run the suite beside the first.
 */
const port = Number(process.env.PORT ?? 4173);
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node scripts/serve.mjs`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: { PORT: String(port) },
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 1100 } },
    },
    {
      name: 'phone',
      use: { ...devices['iPhone 13'] },
    },
  ],
});

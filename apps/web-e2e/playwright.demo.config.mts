import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env['DEMO_BASE_URL'] || 'http://localhost:4200';
const slowMo = Number(process.env['DEMO_SLOW_MO'] ?? '350');

/**
 * Dedicated Playwright configuration for the interactive end-user demo showcase.
 *
 * Run step-by-step in Playwright Debug Mode:
 *   pnpm exec playwright test -c apps/web-e2e/playwright.demo.config.mts --debug
 */
export default defineConfig({
  testDir: './src',
  testMatch: '**/*.demo.ts',
  timeout: 0,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    viewport: { width: 1360, height: 860 },
    actionTimeout: 15_000,
    launchOptions: {
      slowMo: Number.isFinite(slowMo) ? slowMo : 350,
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});

// Konfiguracja Playwright dla testów E2E (D-07, T-10).
// Domyślnie bez webServer - stos stawia CI przez docker compose.
// `E2E_DEV_SERVER=1` uruchamia lokalny dev server Vite (szybka pętla developerska).
import { defineConfig, devices } from '@playwright/test'

const wCi = !!process.env.CI
const devServer = process.env.E2E_DEV_SERVER === '1'

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  forbidOnly: wCi,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  retries: wCi ? 0 : 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? (devServer ? 'http://127.0.0.1:5173' : 'http://localhost:8080'),
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: devServer
    ? {
        command: 'npm run dev --workspace @ordynariat/web -- --host 127.0.0.1 --port 5173 --strictPort',
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: true,
        timeout: 120_000,
      }
    : undefined,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
})

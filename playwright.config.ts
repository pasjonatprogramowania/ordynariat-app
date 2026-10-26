// Konfiguracja Playwright dla testów E2E (D-07, T-10/T-11).
// Bez webServer — stos stawia CI przez docker compose,
// a wybór przeglądarek i retry zależy od środowiska.
import { defineConfig, devices } from '@playwright/test'

const wCi = !!process.env.CI

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  forbidOnly: wCi,
  retries: wCi ? 0 : 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-safari', use: { ...devices['iPhone 13'] } },
    {
      // Offline (T-11): service workers muszą być dozwolone, inaczej
      // test cache'owania nie ma sensu.
      name: 'chromium-offline',
      use: { ...devices['Desktop Chrome'], serviceWorkers: 'allow' },
    },
  ],
})

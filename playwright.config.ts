/**
 * Konfiguracja Playwright E2E (T-10, T-11).
 *
 * Scenariusze krytyczne na prawdziwym stosie (web + admin + PocketBase).
 * Docker NIE jest wymagany do samego uruchomienia listy testów
 * (`npx playwright test --list`); pełny przebieg stawia compose (D-01).
 */
import { defineConfig, devices } from '@playwright/test'

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:8080'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 13'] },
    },
    {
      // Offline (T-11): service workers muszą być dozwolone, inaczej
      // test cache'owania nie ma sensu.
      name: 'chromium-offline',
      use: { ...devices['Desktop Chrome'], serviceWorkers: 'allow' },
    },
  ],
  // Uwaga: repo nie ma jeszcze usługi Caddy na :8080 ani `/healthz`
  // (infra/docker ma tylko `api` z healthcheckiem `/api/health` na :8090).
  // Dopóki Caddy nie istnieje (D-01/D-14), webServer czeka na API.
  webServer: {
    command: 'docker compose -f infra/docker/docker-compose.yml up -d --build',
    url: 'http://127.0.0.1:8090/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 300000,
  },
})

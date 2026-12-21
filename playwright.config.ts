// Konfiguracja Playwright dla testów E2E (D-07, T-10/T-11).
// Bez webServer - stos stawia CI przez docker compose,
// a wybór przeglądarek i retry zależy od środowiska.
// `E2E_DEV_SERVER=1` uruchamia lokalny dev server Vite (szybka pętla developerska).
import { defineConfig, devices } from '@playwright/test'

const wCi = !!process.env.CI
const devServer = process.env.E2E_DEV_SERVER === '1'

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  // Pliki jadą na jednym workerze: wszystkie scenariusze dzielą jedną bazę demo,
  // a np. chat-e2ee przenosi uczestnika między grupami i usuwa swoje pokoje —
  // równoległe pliki dawały room_not_found/no_valid_users w attendance (2026-12-10).
  workers: 1,
  forbidOnly: wCi,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  // OTP w CI bywa gubione przez atrapę mailera — jeden retry daje świeży adres
  // i kod. Lokalnie nie ukrywamy niestabilności ponowieniem.
  retries: wCi ? 1 : 0,
  // Konto admina logujemy raz przed workerami (cooldown OTP 60 s na adres) — patrz global-setup.ts.
  globalSetup: './tests/e2e/global-setup.ts',
  // JSON jest wejściem bramki wymaganych scenariuszy (#395).
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report' }],
    ['json', { outputFile: 'test-results/playwright.json' }],
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? (devServer ? 'http://127.0.0.1:5173' : 'http://localhost:8080'),
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    // #367: E2E sprawdza interfejs bez ruchu - elementy nie uciekają spod kliknięcia.
    reducedMotion: 'reduce',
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
    { name: 'mobile-safari', use: { ...devices['iPhone 13'] } },
    {
      // Android WebView to nie Chromium, ale Pixel 7 łapie layout mobilny,
      // safe-area i podstawowe API (A-13).
      name: 'pixel-7',
      use: { ...devices['Pixel 7'] },
    },
    {
      // Offline (T-11): service workers muszą być dozwolone, inaczej
      // test cache'owania nie ma sensu.
      name: 'chromium-offline',
      use: { ...devices['Desktop Chrome'], serviceWorkers: 'allow' },
    },
  ],
})

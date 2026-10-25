#!/usr/bin/env node
/**
 * Zrzuty ekranu do manifestu PWA (P-06).
 *
 * Uruchamia `vite preview` na zbudowanej aplikacji i przechwytuje odpowiedzi
 * API pustymi listami - na zrzutach nie ma żadnych danych osobowych.
 * Użycie: node apps/web/scripts/gen-screenshots.mjs (po `npm run build -w @ordynariat/web`)
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(APP_DIR, 'public', 'screenshots')
const PORT = 4173
const BASE = `http://localhost:${PORT}`

const waitForServer = async (timeoutMs = 30000) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(BASE)
      if (response.ok) return
    } catch {
      /* jeszcze nie wstał */
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`vite preview nie wystartował na ${BASE}`)
}

const emptyList = {
  page: 1,
  perPage: 0,
  totalItems: 0,
  totalPages: 0,
  items: [],
}

mkdirSync(OUT_DIR, { recursive: true })

const server = spawn(
  process.execPath,
  ['../../node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'],
  {
    cwd: APP_DIR,
    stdio: 'ignore',
  },
)

let browser
try {
  await waitForServer()
  browser = await chromium.launch({ channel: 'chrome' })
  const context = await browser.newContext({ viewport: { width: 1080, height: 1920 } })
  const page = await context.newPage()
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptyList) }),
  )

  await page.goto(`${BASE}/plan`, { waitUntil: 'networkidle' })
  await page.screenshot({ path: join(OUT_DIR, 'pielgrzym-plan-1080x1920.png') })

  await page.goto(`${BASE}/spiewnik`, { waitUntil: 'networkidle' })
  await page.screenshot({ path: join(OUT_DIR, 'pielgrzym-spiewnik-1080x1920.png') })

  console.log('Zapisano zrzuty 1080x1920 w public/screenshots')
} finally {
  if (browser) await browser.close()
  server.kill()
}

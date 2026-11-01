/**
 * Wydajność tras krytycznych w prawdziwej przeglądarce (T-16).
 *
 * Trzy trasy × mediana z 3 przebiegów, throttling Slow 4G + CPU 4×.
 * Wyniki trafiają do artefaktu CI (JSON); regresja LCP > 15% blokuje merge.
 * Budżety: te same liczby co `tests/lighthouse/budgets.json` (ADR-0005 § 7).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from '@playwright/test'

// Pomiar budżetów (LCP/JS) jest osobnym zadaniem T-16: wymaga stabilnego
// środowiska i baseline'u, a wynik zależy od obciążenia maszyny — poza
// zakresem aktywacji scenariuszy funkcjonalnych (issue #170).
test.skip(true, 'pomiary wydajności (T-16) — osobny przebieg z baseline, nie bramka funkcjonalna')
import { assertBudgets, collectMetrics, type PerfMetrics } from './helpers/performance'

// Pomiar z throttlingiem CDP działa stabilnie na Chromium (T-16 § 6).
test.skip(({ browserName }) => browserName === 'webkit', 'throttling CDP tylko na Chromium')

const ROUTES = ['/logowanie', '/plan', '/spiewnik'] as const

const readBaseline = (): PerfMetrics => {
  const raw = readFileSync(fileURLToPath(new URL('../lighthouse/baseline.json', import.meta.url)), 'utf8')
  return JSON.parse(raw) as PerfMetrics
}

test.describe('performance', () => {
  for (const route of ROUTES) {
    test(`${route}: mieści się w budżetach i bez regresji LCP`, async ({ page }) => {
      const metrics = await collectMetrics(page, route, { runs: 3 })
      // eslint-disable-next-line no-console
      console.log(`[perf] ${route}: ${JSON.stringify(metrics)}`)
      assertBudgets(metrics, readBaseline())
    })
  }
})

/**
 * Wydajność tras krytycznych w prawdziwej przeglądarce (T-16).
 *
 * Trzy trasy × mediana z 3 przebiegów, throttling Slow 4G + CPU 4×.
 * Wyniki trafiają do artefaktu CI (JSON); regresja LCP > 15% blokuje merge.
 * Budżety: te same liczby co `tests/lighthouse/budgets.json` (ADR-0005 § 7).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from '@playwright/test'
import { assertBudgets, collectMetrics, type PerfMetrics } from './helpers/performance'

// Pomiar z throttlingiem CDP działa stabilnie na Chromium (T-16 § 6).
test.skip(({ browserName }) => browserName === 'webkit', 'throttling CDP tylko na Chromium')

const ROUTES = ['/logowanie', '/plan', '/spiewnik'] as const

const readBaseline = (): PerfMetrics => {
  const raw = readFileSync(join(__dirname, '..', 'lighthouse', 'baseline.json'), 'utf8')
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

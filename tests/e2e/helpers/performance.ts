/**
 * Pomiar i budżety wydajności w E2E (T-16).
 *
 * Funkcje czyste (`medianOf`, `assertBudgets`, `regressionOf`) nie dotykają
 * przeglądarki — testuje je `tests/unit/e2e/performance.spec.ts`.
 * Z przeglądarki korzysta tylko `collectMetrics` (CDP + PerformanceObserver).
 */
import type { Page } from '@playwright/test'

/** Budżety z ADR-0005 § 7 (te same liczby co w `tests/lighthouse/budgets.json`). */
export const BUDGETS = {
  /** LCP (ms) — telefon w trasie, Slow 4G. */
  lcpMs: 2500,
  /** CLS — brak przesunięć layoutu. */
  cls: 0.1,
  /** TTI przybliżone (ms). */
  ttiMs: 3500,
  /** Początkowy JS (kB, gzip). */
  initialJsKb: 275, // ADR-0094
  /** Dopuszczalna regresja LCP względem bazy. */
  regressionLimit: 0.15,
} as const

export interface PerfMetrics {
  lcpMs: number
  cls: number
  ttiMs: number
  initialJsKb: number
  measuredAt: string
}

/** Mediana — pojedynczy pomiar w CI jest zbyt niestabilny (T-16 § 7). */
export const medianOf = (values: number[]): number => {
  if (values.length === 0) throw new Error('medianOf: pusta lista pomiarów')
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Względna zmiana LCP względem bazy (dodatnia = regresja). */
export const regressionOf = (currentLcpMs: number, baselineLcpMs: number): number => {
  if (baselineLcpMs <= 0) throw new Error('regressionOf: baza musi być dodatnia')
  return (currentLcpMs - baselineLcpMs) / baselineLcpMs
}

/**
 * Rzuca z czytelnym komunikatem przy naruszonym budżecie albo regresji LCP.
 * `baseline` jest opcjonalna — bez niej sprawdzane są tylko budżety stałe.
 */
export const assertBudgets = (metrics: PerfMetrics, baseline?: PerfMetrics): void => {
  const failures: string[] = []
  if (metrics.lcpMs > BUDGETS.lcpMs) failures.push(`LCP ${metrics.lcpMs} ms > ${BUDGETS.lcpMs} ms`)
  if (metrics.cls > BUDGETS.cls) failures.push(`CLS ${metrics.cls} > ${BUDGETS.cls}`)
  if (metrics.ttiMs > BUDGETS.ttiMs) failures.push(`TTI ${metrics.ttiMs} ms > ${BUDGETS.ttiMs} ms`)
  if (metrics.initialJsKb > BUDGETS.initialJsKb)
    failures.push(`initial JS ${metrics.initialJsKb} kB > ${BUDGETS.initialJsKb} kB`)
  if (baseline) {
    const regression = regressionOf(metrics.lcpMs, baseline.lcpMs)
    if (regression > BUDGETS.regressionLimit) {
      failures.push(
        `regresja LCP +${(regression * 100).toFixed(1)}% względem bazy ${baseline.lcpMs} ms (limit +${BUDGETS.regressionLimit * 100}%)`,
      )
    }
  }
  if (failures.length > 0) throw new Error(`Budżet wydajności naruszony:\n- ${failures.join('\n- ')}`)
}

/** Bieżący pomiar w załadowanej stronie (LCP/CLS/TTI + transfer JS z własnego originu). */
const readSingleSample = async (page: Page): Promise<Omit<PerfMetrics, 'measuredAt'>> => {
  const sample = await page.evaluate(() => {
    const lcpEntries = performance.getEntriesByType('largest-contentful-paint') as Array<
      PerformanceEntry & { startTime: number }
    >
    const layoutEntries = performance.getEntriesByType('layout-shift') as Array<
      PerformanceEntry & { value: number; hadRecentInput: boolean }
    >
    const nav = performance.getEntriesByType('navigation')[0] as
      (PerformanceEntry & { domContentLoadedEventEnd: number; loadEventEnd: number }) | undefined
    const jsBytes = performance
      .getEntriesByType('resource')
      .filter(
        (entry) =>
          entry.name.startsWith(window.location.origin) &&
          (entry.name.endsWith('.js') || entry.name.includes('.js?')),
      )
      .reduce((sum, entry) => sum + ((entry as PerformanceResourceTiming).transferSize ?? 0), 0)
    return {
      lcpMs: lcpEntries.length > 0 ? lcpEntries[lcpEntries.length - 1]!.startTime : 0,
      cls: layoutEntries
        .filter((entry) => !entry.hadRecentInput)
        .reduce((sum, entry) => sum + entry.value, 0),
      ttiMs: nav ? nav.loadEventEnd : 0,
      initialJsKb: Math.round(jsBytes / 1024),
    }
  })
  return sample
}

/**
 * Mediana z `runs` przebiegów trasy (throttling 4G + CPU 4× — bez tego test
 * mierzy szybkość maszyny CI, a nie telefon użytkownika).
 */
export const collectMetrics = async (
  page: Page,
  route: string,
  options?: { runs?: number },
): Promise<PerfMetrics> => {
  const runs = options?.runs ?? 3
  const client = await page.context().newCDPSession(page)
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 170,
    downloadThroughput: 1600 * 1024,
    uploadThroughput: 750 * 1024,
  })
  await client.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const lcp: number[] = []
  const cls: number[] = []
  const tti: number[] = []
  const js: number[] = []
  for (let i = 0; i < runs; i++) {
    await page.goto(route, { waitUntil: 'load' })
    await page.waitForLoadState('networkidle').catch(() => undefined)
    const sample = await readSingleSample(page)
    lcp.push(sample.lcpMs)
    cls.push(sample.cls)
    tti.push(sample.ttiMs)
    js.push(sample.initialJsKb)
  }
  return {
    lcpMs: Math.round(medianOf(lcp)),
    cls: medianOf(cls),
    ttiMs: Math.round(medianOf(tti)),
    initialJsKb: Math.round(medianOf(js)),
    measuredAt: new Date().toISOString(),
  }
}

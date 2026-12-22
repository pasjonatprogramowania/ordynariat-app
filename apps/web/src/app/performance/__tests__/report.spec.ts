import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as lighthouseReport from '../../../../../../tests/lighthouse/report.mjs'
import lighthouserc from '../../../../../../tests/lighthouse/lighthouserc.json'

const { compareReports, metricsFromLighthouse, LCP_RTT_TOLERANCE_MS, TBT_BUDGET_MS } = lighthouseReport

const baseline = { lcpMs: 2000, cls: 0.05, tbtMs: 200, startJsKb: 250 }

const current = (lcpMs: number) => ({ lcpMs, cls: 0.05, tbtMs: 200, startJsKb: 240 })

type RepresentativeReport = { route: string; path: string }

/**
 * `env.d.ts` deklaruje tylko część eksportów `report.mjs`; zawężamy moduł
 * strażnikiem typu zamiast rzutowania, żeby test nowego eksportu się typował.
 */
const isMultiRouteReportExport = (
  value: unknown,
): value is { findRepresentativeReports: (dir?: string) => RepresentativeReport[] } =>
  typeof value === 'object' &&
  value !== null &&
  'findRepresentativeReports' in value &&
  typeof value.findRepresentativeReports === 'function'

const findRepresentativeReports = (dir: string): RepresentativeReport[] => {
  const loaded: unknown = lighthouseReport
  if (!isMultiRouteReportExport(loaded)) {
    throw new Error('report.mjs nie eksportuje findRepresentativeReports')
  }
  return loaded.findRepresentativeReports(dir)
}

const manifestEntry = (route: string, file: string, representative = true) => ({
  url: `http://localhost:4173${route}`,
  isRepresentativeRun: representative,
  jsonPath: file,
})

const withReportsDir = (entries: Array<ReturnType<typeof manifestEntry>>, check: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'lighthouse-report-'))
  try {
    for (const { jsonPath } of entries) {
      writeFileSync(
        join(dir, jsonPath),
        JSON.stringify({ audits: { 'largest-contentful-paint': { numericValue: 1000 } } }),
      )
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(entries))
    check(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('porównanie raportu Lighthouse z bazą', () => {
  it('LCP gorsze o 20% oznacza regresję', () => {
    expect(compareReports(current(2400), baseline).lcpRegressed).toBe(true)
  })

  it('LCP lepsze o 5% nie jest regresją', () => {
    expect(compareReports(current(1900), baseline).lcpRegressed).toBe(false)
  })

  it('regresja LCP liczy najniższy przebieg z tolerancją jednego RTT', () => {
    const base = { lcpMs: 604.2, cls: 0, tbtMs: 5, startJsKb: 238 }
    expect(LCP_RTT_TOLERANCE_MS).toBe(175)
    expect(compareReports(current(772), base, 772).lcpRegressed).toBe(false)
    expect(compareReports(current(905), base, 905).lcpRegressed).toBe(true)
    expect(compareReports(current(1500), base, 609).lcpRegressed).toBe(false)
  })

  it('zwraca tabelę zmian dla wszystkich metryk', () => {
    const { rows } = compareReports(current(2100), baseline)

    expect(rows.map((row) => row.name)).toEqual(['LCP (ms)', 'CLS', 'TBT (ms)', 'Start JS (gzip, kB)'])
    expect(rows[0]?.change).toBe('+5.0%')
    expect(rows[3]?.change).toBe('-4.0%')
  })

  it('TBT pokazuje różnicę w ms, bo przy bazie kilku ms procenty są szumem', () => {
    const { rows } = compareReports(
      { lcpMs: 607.7, cls: 0, tbtMs: 79, startJsKb: 238.9 },
      { lcpMs: 604.2, cls: 0, tbtMs: 5, startJsKb: 238.1 },
    )

    expect(rows[2]?.change).toBe('+74.0 ms')
  })

  it('CLS pokazuje różnicę bezwzględną, bo przy bazie bliskiej zera procenty są szumem', () => {
    const { rows } = compareReports(
      { lcpMs: 600, cls: 0, tbtMs: 5, startJsKb: 238 },
      { lcpMs: 600, cls: 0.0088, tbtMs: 5, startJsKb: 238 },
    )

    expect(rows[1]?.change).toBe('-0.009')
  })

  it('budżet TBT w raporcie zgadza się z asercją w lighthouserc.json', () => {
    const tbt = lighthouserc.ci.assert.assertions['total-blocking-time']

    const options = tbt.find((entry) => typeof entry === 'object')

    expect(typeof options === 'object' ? options.maxNumericValue : undefined).toBe(TBT_BUDGET_MS)
  })

  it('wyciąga metryki z formatu Lighthouse', () => {
    const metrics = metricsFromLighthouse({
      audits: {
        'largest-contentful-paint': { numericValue: 1234 },
        'cumulative-layout-shift': { numericValue: 0.02 },
        'total-blocking-time': { numericValue: 90 },
        'resource-summary:script:size': { numericValue: 150000 },
      },
    })

    expect(metrics).toEqual({ lcpMs: 1234, cls: 0.02, tbtMs: 90 })
  })
})

describe('wybór raportów z manifestu LHCI', () => {
  it('findLatestReport wybiera /plan, gdy /logowanie jest wcześniej w manifeście', () => {
    withReportsDir(
      [manifestEntry('/logowanie', 'logowanie.json'), manifestEntry('/plan', 'plan.json')],
      (dir) => {
        expect(lighthouseReport.findLatestReport(dir)).toBe(join(dir, 'plan.json'))
      },
    )
  })

  it('findRepresentativeReports zwraca 4 trasy bez duplikatów', () => {
    withReportsDir(
      [
        manifestEntry('/logowanie', 'logowanie.json'),
        manifestEntry('/plan', 'plan.json'),
        manifestEntry('/plan', 'plan-2.json'),
        manifestEntry('/spiewnik', 'spiewnik.json'),
        manifestEntry('/mapa', 'mapa.json'),
        manifestEntry('/mapa', 'mapa-2.json', false),
      ],
      (dir) => {
        const reports = findRepresentativeReports(dir)

        expect(reports.map(({ route }) => route)).toEqual(['/logowanie', '/plan', '/spiewnik', '/mapa'])
        expect(reports.every(({ path }) => existsSync(path))).toBe(true)
      },
    )
  })
})

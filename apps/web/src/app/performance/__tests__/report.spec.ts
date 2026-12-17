import { describe, expect, it } from 'vitest'
import {
  compareReports,
  metricsFromLighthouse,
  TBT_BUDGET_MS,
} from '../../../../../../tests/lighthouse/report.mjs'
import lighthouserc from '../../../../../../tests/lighthouse/lighthouserc.json'

const baseline = { lcpMs: 2000, cls: 0.05, tbtMs: 200, startJsKb: 250 }

const current = (lcpMs: number) => ({ lcpMs, cls: 0.05, tbtMs: 200, startJsKb: 240 })

describe('porównanie raportu Lighthouse z bazą', () => {
  it('LCP gorsze o 20% oznacza regresję', () => {
    expect(compareReports(current(2400), baseline).lcpRegressed).toBe(true)
  })

  it('LCP lepsze o 5% nie jest regresją', () => {
    expect(compareReports(current(1900), baseline).lcpRegressed).toBe(false)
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

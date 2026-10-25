import { describe, expect, it } from 'vitest'
import { compareReports, metricsFromLighthouse } from '../../../../../../tests/lighthouse/report.mjs'

const baseline = { lcpMs: 2000, cls: 0.05, tbtMs: 200, initialJsKb: 250 }

const current = (lcpMs: number) => ({ lcpMs, cls: 0.05, tbtMs: 200, initialJsKb: 240 })

describe('porównanie raportu Lighthouse z bazą', () => {
  it('LCP gorsze o 20% oznacza regresję', () => {
    expect(compareReports(current(2400), baseline).lcpRegressed).toBe(true)
  })

  it('LCP lepsze o 5% nie jest regresją', () => {
    expect(compareReports(current(1900), baseline).lcpRegressed).toBe(false)
  })

  it('zwraca tabelę zmian dla wszystkich metryk', () => {
    const { rows } = compareReports(current(2100), baseline)

    expect(rows.map((row) => row.name)).toEqual(['LCP (ms)', 'CLS', 'TBT (ms)', 'initial JS (kB)'])
    expect(rows[0]?.change).toBe('+5.0%')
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

    expect(metrics).toEqual({ lcpMs: 1234, cls: 0.02, tbtMs: 90, scriptBytes: 150000 })
  })
})

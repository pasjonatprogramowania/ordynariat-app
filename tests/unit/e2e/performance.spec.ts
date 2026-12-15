/**
 * Testy jednostkowe budżetów wydajności (T-16).
 *
 * Czyste funkcje z `tests/e2e/helpers/performance.ts` — bez przeglądarki,
 * bez sieci (projekt `unit`, środowisko node).
 */
import { describe, expect, it } from 'vitest'
import { assertBudgets, medianOf, regressionOf, type PerfMetrics } from '../../e2e/helpers/performance'

const okMetrics = (overrides?: Partial<PerfMetrics>): PerfMetrics => ({
  lcpMs: 2000,
  cls: 0.05,
  ttiMs: 3000,
  initialJsKb: 200,
  measuredAt: '2026-10-25T00:00:00.000Z',
  ...overrides,
})

describe('assertBudgets', () => {
  it('przechodzi przy LCP 2000 ms i CLS 0,05', () => {
    expect(() => assertBudgets(okMetrics())).not.toThrow()
  })

  it('failuje przy LCP 3000 ms', () => {
    expect(() => assertBudgets(okMetrics({ lcpMs: 3000 }))).toThrow(/LCP/)
  })

  it('failuje przy CLS 0,15', () => {
    expect(() => assertBudgets(okMetrics({ cls: 0.15 }))).toThrow(/CLS/)
  })

  it('failuje przy TTI powyżej budżetu', () => {
    expect(() => assertBudgets(okMetrics({ ttiMs: 5000 }))).toThrow(/TTI/)
  })

  it('przepuszcza initial JS 260 kB (budżet 275 kB, ADR-0094)', () => {
    expect(() => assertBudgets(okMetrics({ initialJsKb: 260 }))).not.toThrow()
  })

  it('failuje przy initial JS powyżej 275 kB', () => {
    expect(() => assertBudgets(okMetrics({ initialJsKb: 300 }))).toThrow(/initial JS/)
  })

  it('regresja LCP o 10% względem bazy przechodzi', () => {
    const baseline = okMetrics({ lcpMs: 2000 })
    expect(() => assertBudgets(okMetrics({ lcpMs: 2200 }), baseline)).not.toThrow()
  })

  it('regresja LCP o 20% względem bazy failuje', () => {
    const baseline = okMetrics({ lcpMs: 2000 })
    expect(() => assertBudgets(okMetrics({ lcpMs: 2400 }), baseline)).toThrow(/regresji|regresja/)
  })
})

describe('medianOf', () => {
  it('zwraca medianę z nieparzystej liczby próbek', () => {
    expect(medianOf([3000, 1000, 2000])).toBe(2000)
  })

  it('uśrednia dwie środkowe przy parzystej liczbie', () => {
    expect(medianOf([1000, 3000])).toBe(2000)
  })

  it('rzuca przy pustej liście', () => {
    expect(() => medianOf([])).toThrow()
  })
})

describe('regressionOf', () => {
  it('liczy względną zmianę LCP', () => {
    expect(regressionOf(2200, 2000)).toBeCloseTo(0.1)
  })

  it('rzuca przy niedodatniej bazie', () => {
    expect(() => regressionOf(2000, 0)).toThrow()
  })
})

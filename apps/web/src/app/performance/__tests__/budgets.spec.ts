import { describe, expect, it } from 'vitest'
import budgets from '../../../../../../tests/lighthouse/budgets.json'
import lighthouserc from '../../../../../../tests/lighthouse/lighthouserc.json'

describe('budżety wydajności', () => {
  it('zawiera wszystkie progi z ADR-0005 § 7 (initial JS: ADR-0094)', () => {
    expect(budgets.initialJsBytes).toBe(281600)
    expect(budgets.lcpMs).toBe(2500)
    expect(budgets.ttiMs).toBe(3500)
    expect(budgets.cls).toBe(0.1)
    expect(budgets.tbtMs).toBe(300)
    expect(budgets.performanceScore).toBe(0.9)
    expect(budgets.cssBytes).toBe(60000)
  })

  it('nie podnosi budżetu initial JS powyżej 275 kB (ADR-0094)', () => {
    expect(budgets.initialJsBytes).toBeLessThanOrEqual(275 * 1024)
  })

  it('suma zasobów mieści się w 1,5 MB', () => {
    expect(budgets.totalBytes).toBe(1500000)
    expect(budgets.fontsBytes).toBeLessThanOrEqual(budgets.totalBytes)
  })
})

describe('asercja Lighthouse (ADR-0094)', () => {
  it('limit skryptów na /plan ma zapas 25 kB ponad budżet initial JS', () => {
    const [, options] = lighthouserc.ci.assert.assertions['resource-summary:script:size']
    expect(options).toEqual({ maxNumericValue: 300 * 1024 })
    expect(options).toEqual({ maxNumericValue: budgets.initialJsBytes + 25 * 1024 })
  })
})

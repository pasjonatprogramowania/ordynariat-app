import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_SAMPLES, PERF_STORAGE_KEY, measureFirstRender, readPerformanceSamples } from '../firstRender'
import { getPerformanceReport } from '../report'

const navigationEntry = {
  responseStart: 12.4,
  domContentLoadedEventEnd: 250.6,
  loadEventEnd: 480.2,
}

const stubPerformance = (paintEntries: Array<{ entryType: string; startTime: number }>) => {
  vi.stubGlobal('performance', {
    getEntriesByType: (type: string) => (type === 'navigation' ? [navigationEntry] : []),
    getEntriesByName: (name: string) => (name === 'first-contentful-paint' ? paintEntries : []),
  })
}

const sample = (index: number) => ({
  ttfBMs: 10,
  domContentLoadedMs: 100 + index,
  firstContentfulPaintMs: 200 + index,
  loadEventEndMs: 300,
  recordedAt: new Date(2026, 0, 1, 0, index).toISOString(),
})

beforeEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('measureFirstRender', () => {
  it('zbiera cztery liczby i zapisuje próbkę', () => {
    stubPerformance([{ entryType: 'paint', startTime: 100.4 }])

    const metrics = measureFirstRender()

    expect(metrics).toEqual({
      ttfBMs: 12,
      domContentLoadedMs: 251,
      firstContentfulPaintMs: 100,
      loadEventEndMs: 480,
      recordedAt: expect.any(String),
    })
    expect(readPerformanceSamples()).toHaveLength(1)
  })

  it('przy braku first-contentful-paint zwraca null w polu, bez wyjątku', () => {
    stubPerformance([])

    const metrics = measureFirstRender()

    expect(metrics?.firstContentfulPaintMs).toBeNull()
    expect(metrics?.ttfBMs).toBe(12)
  })

  it('ogranicza historię do 50 najnowszych pomiarów', () => {
    localStorage.setItem(
      PERF_STORAGE_KEY,
      JSON.stringify(Array.from({ length: MAX_SAMPLES }, (_, index) => sample(index))),
    )
    stubPerformance([{ entryType: 'paint', startTime: 50 }])

    measureFirstRender()

    const samples = readPerformanceSamples()
    expect(samples).toHaveLength(MAX_SAMPLES)
    expect(samples[0]?.domContentLoadedMs).toBe(101)
    expect(samples.at(-1)?.firstContentfulPaintMs).toBe(50)
  })

  it('nie zapisuje żadnych danych identyfikujących użytkownika', () => {
    stubPerformance([{ entryType: 'paint', startTime: 50 }])
    measureFirstRender()

    const keys = Object.keys(readPerformanceSamples()[0] ?? {}).sort()
    expect(keys).toEqual([
      'domContentLoadedMs',
      'firstContentfulPaintMs',
      'loadEventEndMs',
      'recordedAt',
      'ttfBMs',
    ])
  })

  it('zwraca null, gdy API Performance jest niedostępne', () => {
    vi.stubGlobal('performance', { getEntriesByType: () => [] })

    expect(measureFirstRender()).toBeNull()
  })
})

describe('getPerformanceReport', () => {
  it('bez próbek zwraca pustą listę i medianę null', () => {
    expect(getPerformanceReport()).toEqual({ samples: [], median: null })
  })

  it('liczy medianę per pole', () => {
    localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify([sample(0), sample(10), sample(20), sample(30)]))

    const report = getPerformanceReport()

    expect(report.median?.domContentLoadedMs).toBe(115)
    expect(report.median?.firstContentfulPaintMs).toBe(215)
  })
})

/**
 * Raport z lokalnych pomiarów startu (P-10) - dane dla ekranu "Stan aplikacji".
 * Mediana liczona per pole; próbki bez danego znacznika są pomijane.
 */
import { readPerformanceSamples } from './firstRender'
import type { FirstRenderMetrics } from './firstRender'

export interface PerformanceReport {
  samples: FirstRenderMetrics[]
  median: FirstRenderMetrics | null
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2)
    : (sorted[middle] ?? null)
}

const column = (
  samples: FirstRenderMetrics[],
  key: keyof Omit<FirstRenderMetrics, 'recordedAt'>,
): number | null =>
  median(samples.map((sample) => sample[key]).filter((value): value is number => value !== null))

/** Zwraca próbki i medianę; przy braku danych mediana jest `null`. */
export const getPerformanceReport = (): PerformanceReport => {
  const samples = readPerformanceSamples()
  if (samples.length === 0) return { samples, median: null }
  return {
    samples,
    median: {
      ttfBMs: column(samples, 'ttfBMs'),
      domContentLoadedMs: column(samples, 'domContentLoadedMs'),
      firstContentfulPaintMs: column(samples, 'firstContentfulPaintMs'),
      loadEventEndMs: column(samples, 'loadEventEndMs'),
      recordedAt: new Date().toISOString(),
    },
  }
}

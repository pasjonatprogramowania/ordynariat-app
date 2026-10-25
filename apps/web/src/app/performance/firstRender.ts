/**
 * Pomiar realnego czasu pierwszego renderu (P-10).
 *
 * Zbiera znaczniki `PerformanceNavigationTiming` i `first-contentful-paint`,
 * zapisuje wyłącznie liczby i znacznik czasu w `localStorage`. Zero danych
 * osobowych, zero identyfikatorów urządzenia, zero wysyłki na zewnątrz.
 */
export const PERF_STORAGE_KEY = 'ordynariat:perf'
export const MAX_SAMPLES = 50

export interface FirstRenderMetrics {
  ttfBMs: number | null
  domContentLoadedMs: number | null
  firstContentfulPaintMs: number | null
  loadEventEndMs: number | null
  recordedAt: string
}

const round = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null

/** Odczytuje próbki; uszkodzony wpis traktuje jak pustą tablicę. */
export const readPerformanceSamples = (): FirstRenderMetrics[] => {
  try {
    const raw = localStorage.getItem(PERF_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as FirstRenderMetrics[]) : []
  } catch {
    return []
  }
}

const saveSample = (sample: FirstRenderMetrics): void => {
  try {
    const samples = [...readPerformanceSamples(), sample].slice(-MAX_SAMPLES)
    localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify(samples))
  } catch {
    /* tryb prywatny - pomiar zostaje tylko w pamięci */
  }
}

/**
 * Mierzy bieżące wejście na stronę i dopisuje próbkę do historii.
 * Zwraca `null`, gdy API `Performance` jest niedostępne lub nie ma wpisu
 * nawigacji - brak pomiaru nie może wywrócić aplikacji.
 */
export const measureFirstRender = (): FirstRenderMetrics | null => {
  if (typeof performance === 'undefined') return null

  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (!navigation) return null

  const paint = performance
    .getEntriesByName('first-contentful-paint')
    .find((entry) => entry.entryType === 'paint')

  const sample: FirstRenderMetrics = {
    ttfBMs: round(navigation.responseStart),
    domContentLoadedMs: round(navigation.domContentLoadedEventEnd),
    firstContentfulPaintMs: round(paint?.startTime),
    loadEventEndMs: round(navigation.loadEventEnd),
    recordedAt: new Date().toISOString(),
  }
  saveSample(sample)
  return sample
}

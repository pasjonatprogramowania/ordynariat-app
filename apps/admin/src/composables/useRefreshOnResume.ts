/**
 * Odświeżenie danych po powrocie do karty (web) albo aplikacji (Cordova).
 *
 * `focus`, `visibilitychange` i `resume` mogą odpalić się kilka razy pod rząd,
 * dlatego odświeżenie jest ograniczone do jednego na `minIntervalMs` (domyślnie
 * 5 s) i nigdy nie nakłada się na siebie (A-15, ADR-0034 pkt 5).
 */
import { onMounted, onUnmounted } from 'vue'

export interface RefreshOnResumeOptions {
  /** Minimalny odstęp między odświeżeniami w ms. */
  minIntervalMs?: number
  /** Wstrzykiwany zegar - testy. */
  now?: () => number
}

export const useRefreshOnResume = (
  refresh: () => void | Promise<void>,
  options: RefreshOnResumeOptions = {},
): void => {
  const minIntervalMs = options.minIntervalMs ?? 5000
  const now = options.now ?? (() => Date.now())
  let lastRunAt = 0
  let running = false

  const trigger = (): void => {
    if (running) return
    const timestamp = now()
    if (timestamp - lastRunAt < minIntervalMs) return
    lastRunAt = timestamp
    running = true
    void Promise.resolve(refresh()).finally(() => {
      running = false
    })
  }

  const onVisibility = (): void => {
    if (document.visibilityState === 'visible') trigger()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', trigger)
    document.addEventListener('resume', trigger)
  })

  onUnmounted(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('focus', trigger)
    document.removeEventListener('resume', trigger)
  })
}

/**
 * Rejestracja service workera wyłącznie w buildzie produkcyjnym (ADR-0005 § 5, ADR-0021).
 *
 * `registerType: 'autoUpdate'` instaluje nową wersję automatycznie; ten moduł
 * ogłasza jednorazowo gotowość do pracy offline (`PWA_OFFLINE_READY_EVENT`).
 */
import { registerSW } from 'virtual:pwa-register'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

export const PWA_OFFLINE_READY_EVENT = 'ordynariat:pwa:offline-ready'

let registered = false

const dispatch = (name: string): void => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name))
}

/**
 * Rejestruje SW raz na życie aplikacji; w dev i w testach nic nie robi.
 * `isProd` jest parametrem tylko po to, żeby test mógł sprawdzić oba warianty
 * bez podmieniania `import.meta.env` (produkcja woła funkcję bez argumentu).
 */
export const registerServiceWorker = async (isProd = import.meta.env.PROD): Promise<void> => {
  if (registered || !isProd) return
  // W Cordowie `sw.js` nie trafia do `www` (A-12), a assety są już lokalne.
  // Offline działa przez localStorage, nie przez cache SW (ADR-0032).
  if (typeof window !== 'undefined' && isCordovaApp()) return
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  registered = true
  registerSW({
    immediate: true,
    onOfflineReady: () => dispatch(PWA_OFFLINE_READY_EVENT),
  })
}

/** Tylko testy - przywraca stan modułu między przypadkami. */
export const resetServiceWorkerForTests = (): void => {
  registered = false
}

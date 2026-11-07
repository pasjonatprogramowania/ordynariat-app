/**
 * Rejestracja service workera wyłącznie w buildzie produkcyjnym (ADR-0005 § 5).
 *
 * `registerType: 'prompt'` oznacza, że nowy SW czeka na decyzję użytkownika;
 * ten moduł tylko go rejestruje i ogłasza zdarzenia, a pasek aktualizacji
 * (`useUpdatePrompt`) decyduje, kiedy przeładować stronę.
 */
import { registerSW } from 'virtual:pwa-register'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

export const PWA_NEED_REFRESH_EVENT = 'ordynariat:pwa:need-refresh'
export const PWA_OFFLINE_READY_EVENT = 'ordynariat:pwa:offline-ready'

type UpdateServiceWorker = (reloadPage?: boolean) => Promise<void>

let updateServiceWorker: UpdateServiceWorker | null = null
let registration: ServiceWorkerRegistration | null = null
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
  updateServiceWorker = registerSW({
    immediate: true,
    onNeedRefresh: () => dispatch(PWA_NEED_REFRESH_EVENT),
    onOfflineReady: () => dispatch(PWA_OFFLINE_READY_EVENT),
    onRegisteredSW: (_swUrl, swRegistration) => {
      registration = swRegistration ?? null
    },
  })
}

/** Wysyła do oczekującego SW polecenie przejęcia kontroli i przeładowuje stronę. */
export const applyServiceWorkerUpdate = async (): Promise<void> => {
  await updateServiceWorker?.(true)
}

/** Ręczne sprawdzenie nowej wersji (ekran ustawień). Nie przeładowuje strony. */
export const checkForServiceWorkerUpdate = async (): Promise<void> => {
  await registration?.update()
}

/** Tylko testy - przywraca stan modułu między przypadkami. */
export const resetServiceWorkerForTests = (): void => {
  registered = false
  updateServiceWorker = null
  registration = null
}

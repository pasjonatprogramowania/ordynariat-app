/**
 * Sprzętowy przycisk Back w Cordovie (A-10).
 *
 * Kolejność: najpierw zamykamy najwyższy dialog/menu, potem wracamy trasą,
 * a na rootcie wychodzimy z aplikacji. W przeglądarce nic nie rejestrujemy -
 * listener `backbutton` istnieje tylko po `deviceready` (ADR-0032).
 */

import { isCordovaApp } from './files.js'

export interface BackNavigation {
  /** Zamyka najwyższy otwarty dialog/menu; `true`, jeśli coś zamknięto. */
  closeTopOverlay: () => boolean
  /** Czy w historii tej aplikacji jest poprzedni ekran. */
  canGoBack: () => boolean
  /** Powrót do poprzedniego ekranu. */
  goBack: () => void
  /** Zamknięcie aplikacji na rootcie. */
  exitApp: () => void
}

/** Decyzja Back: overlay > historia > wyjście. */
export const handleBackButton = (navigation: BackNavigation): void => {
  if (navigation.closeTopOverlay()) return
  if (navigation.canGoBack()) {
    navigation.goBack()
    return
  }
  navigation.exitApp()
}

/**
 * Zamyka najwyższy dialog/menu Quasara przez Escape. Quasar trzyma stos
 * nasłuchów w kolejności otwarcia (`handlers.at(-1)`), więc zdarzenie trafia
 * dokładnie w wierzchnią warstwę. Zwraca `false`, gdy nie ma czego zamyć.
 */
export const closeTopQuasarOverlay = (): boolean => {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false
  if (document.querySelector('.q-dialog, .q-menu') === null) return false

  // Quasar czyta legacy `keyCode` (27), którego konstruktor w części WebView
  // nie ustawia dla zdarzeń syntetycznych - definiujemy je jawnie.
  const dispatch = (type: 'keydown' | 'keyup'): void => {
    const event = new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true })
    Object.defineProperty(event, 'keyCode', { value: 27 })
    Object.defineProperty(event, 'which', { value: 27 })
    window.dispatchEvent(event)
  }
  dispatch('keydown')
  dispatch('keyup')
  return true
}

interface CordovaNavigator extends Navigator {
  app?: { exitApp?: () => void }
}

const hasCordovaAppApi = (nav: Navigator): nav is CordovaNavigator => 'app' in nav

export const exitCordovaApp = (): void => {
  if (typeof navigator !== 'undefined' && hasCordovaAppApi(navigator)) {
    navigator.app?.exitApp?.()
  }
}

const createNavigation = (): BackNavigation => ({
  closeTopOverlay: closeTopQuasarOverlay,
  canGoBack: () => Boolean(window.history.state?.back),
  goBack: () => window.history.back(),
  exitApp: exitCordovaApp,
})

/**
 * Rejestruje `backbutton` po `deviceready`. Poza Cordovą zwraca no-op, więc
 * web i PWA zachowują zwykłe zachowanie przeglądarki.
 *
 * `navigation` pozwala aplikacji zamknąć najpierw własną szufladę.
 */
export const installCordovaBackButton = (
  navigation: BackNavigation = createNavigation(),
  doc: Document = document,
): (() => void) => {
  if (typeof window === 'undefined' || !isCordovaApp()) return () => {}

  const onBack = (): void => handleBackButton(navigation)
  const onReady = (): void => {
    doc.addEventListener('backbutton', onBack, false)
  }

  doc.addEventListener('deviceready', onReady, false)
  return () => {
    doc.removeEventListener('deviceready', onReady)
    doc.removeEventListener('backbutton', onBack)
  }
}

/**
 * Start aplikacji pielgrzyma - Quasar, router, i18n, Pinia (ADR-0015).
 *
 * Ładowany dynamicznie z `main.ts` PO pierwszym malowaniu app shellu,
 * dzięki czemu pierwszy render nie czeka na parsowanie i wykonanie
 * ~180 kB gzip JS (P-09/P-10, ADR-0005 § 1).
 */
import { createApp, watch } from 'vue'
import { createPinia } from 'pinia'
import { AppNetwork, Quasar } from 'quasar'
import langPl from 'quasar/lang/pl'
import { installCordovaLinkHandler } from '@ordynariat/shared/cordova'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { registerServiceWorker } from './pwa/registerServiceWorker'
import { initInstallPrompt } from './pwa/install'

import './quasar-styles.sass'
import '@ordynariat/ui/styles/quasar-surfaces.css'
import './assets/fonts/fonts.css'

import router from './router'
import { installAuthGuard, installFeatureGuard } from './router/guards'
import { isPilgrimageChatNotice, chatViewOwnsNotice } from './utils/chatAvailability'
import { notifyLater } from './app/notifyLater'
import i18n from './i18n'
import { ordinariatBrand, ordinariatNotifyOptions } from '@ordynariat/ui/quasar-brand'
import { mapPilgrimIcon, pilgrimIconSet } from './icon-set'
import App from './App.vue'
import { setNotifyApp } from './app/notifyRegistry'
import { applyEarlyPrefs } from './app/plugins/earlyTheme'
import { measureFirstRender } from './app/performance/firstRender'
import { useUiStore } from './stores/ui'

/** Oddaje wątek między fazami startu - mniejsze zadania zamiast jednego długiego. */
const yieldToMain = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * Floor WebView z ADR-0039: Quasar 2.36.0 (jak 2.35.2) wymaga Chromium 121+ (Chrome/Edge 121).
 * Starszy WebView w Cordovie nie wywala startu, ale UI może sypać się po cichu.
 */
export const MIN_SUPPORTED_CHROME = 121

/** `data-testid` banneru o nieobsługiwanym WebView (wariant C, issue #307). */
export const UNSUPPORTED_WEBVIEW_TESTID = 'unsupported-webview-banner'

/** Wersja major z `Chrome/NNN` w user agencie albo null, gdy jej nie ma. */
export const parseChromeVersion = (userAgent: string): number | null => {
  const match = /Chrome\/(\d+)/.exec(userAgent)
  if (!match) return null
  const version = Number.parseInt(match[1] ?? '', 10)
  return Number.isNaN(version) ? null : version
}

/**
 * Wariant C (ADR-0039): tylko Cordova + znana wersja poniżej flooru.
 * Brak `Chrome/NNN` w UA to brak ostrzeżenia - nie blokujemy na wszelki wypadek.
 */
export const isUnsupportedWebView = (userAgent: string, cordova: boolean): boolean => {
  if (!cordova) return false
  const version = parseChromeVersion(userAgent)
  return version !== null && version < MIN_SUPPORTED_CHROME
}

/**
 * Nieblokujący komunikat o nieobsługiwanym WebView (wariant C).
 * Zwykły `div` w klasach `q-banner` Quasara zamiast komponentu `QBanner`:
 * bootstrap działa poza szablonem Vue, a montowanie drugiej instancji Vue
 * dla jednego paska to przerost. Bez nowych zależności. Idempotentny.
 *
 * @returns true, gdy banner jest widoczny (także gdy już wisiał).
 */
export const maybeShowUnsupportedWebViewBanner = (
  userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  cordova: boolean = isCordovaApp(),
): boolean => {
  if (!isUnsupportedWebView(userAgent, cordova)) return false
  if (document.querySelector(`[data-testid="${UNSUPPORTED_WEBVIEW_TESTID}"]`)) return true
  const version = parseChromeVersion(userAgent)
  const banner = document.createElement('div')
  banner.className = 'q-banner q-px-md q-py-sm bg-warning text-dark'
  banner.setAttribute('data-testid', UNSUPPORTED_WEBVIEW_TESTID)
  // `status`, nie `alert`: informacja, nie błąd blokujący pracę.
  banner.setAttribute('role', 'status')
  banner.textContent =
    version === null
      ? `Twoja wersja WebView jest nieobsługiwana (wymagany Chrome ${MIN_SUPPORTED_CHROME}+). ` +
        'Zaktualizuj aplikację WebView, żeby wszystko działało poprawnie.'
      : `Twoja wersja WebView (Chrome ${version}) jest nieobsługiwana ` +
        `(wymagany Chrome ${MIN_SUPPORTED_CHROME}+). ` +
        'Zaktualizuj aplikację WebView, żeby wszystko działało poprawnie.'
  document.body.prepend(banner)
  return true
}

/** Prace niekrytyczne po pierwszym renderze - nie wydłużają zadania startowego. */
const idle = (fn: () => void): void => {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(fn, { timeout: 2000 })
  } else {
    window.setTimeout(fn, 0)
  }
}

/**
 * Rejestruje SW po pierwszej interakcji albo po 5 s - instalacja precache
 * nie konkuruje ze startem aplikacji (issue #168).
 */
const scheduleServiceWorker = (): void => {
  let started = false
  const start = (): void => {
    if (started) return
    started = true
    void registerServiceWorker()
  }
  window.addEventListener('pointerdown', start, { once: true, passive: true })
  window.addEventListener('keydown', start, { once: true })
  setTimeout(start, 5000)
}

export const bootstrap = async (): Promise<void> => {
  // Motyw i skala tekstu przed jakimkolwiek renderem (P-09).
  applyEarlyPrefs()
  // `beforeinstallprompt` może przyjść przed wejściem w widok instalacji.
  initInstallPrompt()
  // Cordova: linki zewnętrzne otwieramy w systemowej przeglądarce.
  installCordovaLinkHandler()
  const isCordova = isCordovaApp()

  const app = createApp(App)
  setNotifyApp(app)

  // `iconMapFn` czyta Quasar z `config` w runtime, ale brak go w typach
  // `QuasarUIConfiguration` - dokładamy bez rzutowania typu.
  const quasarConfig = {
    brand: ordinariatBrand,
    notify: ordinariatNotifyOptions,
  }
  Object.assign(quasarConfig, { iconMapFn: mapPilgrimIcon })

  app.use(createPinia())
  // Sesja musi istnieć przed pierwszą nawigacją: bramka tras i widoki (mapa)
  // czytają token od razu po reloadzie. Import dynamiczny trzyma api-client
  // poza grafem startowym (P-09, issue #168).
  const { useSessionStore } = await import('./stores/session')
  const session = useSessionStore()
  watch(
    () => session.isAuthenticated,
    async (authenticated, prev) => {
      if (!prev || authenticated) return
      // Store czatu ładuje się dopiero przy wylogowaniu - poza grafem startowym
      // (P-09, budżet initial JS); realtime i tak startuje leniwie z appData.
      const { useChatStore } = await import('./stores/chat')
      const chat = useChatStore()
      chat.stopRealtime()
      chat.resetState()
      if (router.currentRoute.value.meta.requiresAuth) {
        void router.replace({ name: 'logowanie' })
      }
    },
  )
  installAuthGuard(router, () => session)
  // ADR-0093: zakładki wyłączone dla grupy - deep link i trasa po odświeżeniu listy kończą na planie.
  const { useGroupFeaturesStore } = await import('./stores/groupFeatures')
  const groupFeatures = useGroupFeaturesStore()
  const recheckFeatures = installFeatureGuard(
    router,
    () => (session.isAuthenticated ? groupFeatures.disabled : []),
    (tabId) => {
      // Widok czatu sam wyjaśnia, dlaczego wiadomość nie poszła (ADR-0117).
      if (tabId === 'chat' && chatViewOwnsNotice()) return
      notifyLater({
        type: 'warning',
        message: isPilgrimageChatNotice(tabId, groupFeatures.pilgrimageChatDisabled)
          ? i18n.global.t('nav.chatPilgrimageDisabled')
          : i18n.global.t('nav.featureDisabled'),
      })
    },
  )
  watch(() => groupFeatures.disabled, recheckFeatures)
  app.use(router)
  app.use(i18n)
  await yieldToMain()

  app.use(Quasar, {
    // Quasar ustawia `<html lang>` z tego pakietu; bez niego nadpisuje `pl` na `en-US`.
    iconSet: pilgrimIconSet,
    // Wbudowane etykiety a11y Quasara (np. „Wyczyść” przy polu) po polsku.
    lang: langPl,
    config: quasarConfig,
    // Android WebView: `navigator.connection` nie ma addEventListener,
    // więc AppNetwork wywala instalację. W Cordovie stan sieci czyta
    // useNetworkStatus z cordova-plugin-network-information po `deviceready`.
    plugins: isCordova ? {} : { AppNetwork },
  })

  // Motyw i rozmiar tekstu startują z preferencji użytkownika, nie z domyślnych.
  // `applyTheme` (nie sam `Dark.set`): dokłada paletę marki i `data-theme` na boocie,
  // inaczej zmienne `--q-*` rozjeżdżają się do pierwszego togglu (audyt a11y, issue #307).
  const ui = useUiStore()
  ui.applyTheme()
  ui.applyTextScale()
  await yieldToMain()

  app.mount('#app')

  // Po wdrożeniu nowej wersji PWA stare karty mogą mieć przestarzałe nazwy chunków.
  if (typeof window !== 'undefined') {
    window.addEventListener('vite:preloadError', () => {
      try {
        const key = 'ordynariat:chunk-reload-ts'
        const last = Number(sessionStorage.getItem(key) || '0')
        if (Date.now() - last > 15_000) {
          sessionStorage.setItem(key, String(Date.now()))
          window.location.reload()
        }
      } catch {
        window.location.reload()
      }
    })
  }

  // Wariant C (ADR-0039, issue #307): stary WebView dostaje komunikat, nie cichą awarię.
  maybeShowUnsupportedWebViewBanner()

  idle(() => {
    // Pierwszy render mierzymy lokalnie - żadnej telemetrii (P-10, AGENTS.md § 5).
    measureFirstRender()
  })

  // Aktualizacja SW działa automatycznie (`autoUpdate`, ADR-0021).
  scheduleServiceWorker()
}

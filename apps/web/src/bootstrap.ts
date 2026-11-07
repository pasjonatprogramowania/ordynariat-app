/**
 * Start aplikacji pielgrzyma - Quasar, router, i18n, Pinia (ADR-0015).
 *
 * Ładowany dynamicznie z `main.ts` PO pierwszym malowaniu app shellu,
 * dzięki czemu pierwszy render nie czeka na parsowanie i wykonanie
 * ~180 kB gzip JS (P-09/P-10, ADR-0005 § 1).
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { AppNetwork, Dark, Quasar } from 'quasar'
import { installCordovaLinkHandler } from '@ordynariat/shared/cordova'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { registerServiceWorker } from './pwa/registerServiceWorker'

import './quasar-styles.sass'
import '@ordynariat/ui/styles/quasar-surfaces.css'
import './assets/fonts/fonts.css'

import router from './router'
import { installAuthGuard } from './router/guards'
import i18n from './i18n'
import { ordinariatBrand, ordinariatNotify } from './quasar-brand'
import { mapPilgrimIcon, pilgrimIconSet } from './icon-set'
import App from './App.vue'
import { setNotifyApp } from './app/notifyRegistry'
import { applyEarlyPrefs } from './app/plugins/earlyTheme'
import { measureFirstRender } from './app/performance/firstRender'
import { useUiStore } from './stores/ui'

/** Oddaje wątek między fazami startu - mniejsze zadania zamiast jednego długiego. */
const yieldToMain = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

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
  // Cordova: linki zewnętrzne otwieramy w systemowej przeglądarce.
  installCordovaLinkHandler()
  const isCordova = isCordovaApp()

  const app = createApp(App)
  setNotifyApp(app)

  // `iconMapFn` czyta Quasar z `config` w runtime, ale brak go w typach
  // `QuasarUIConfiguration` - dokładamy bez rzutowania typu.
  const quasarConfig = {
    brand: ordinariatBrand,
    notify: ordinariatNotify,
  }
  Object.assign(quasarConfig, { iconMapFn: mapPilgrimIcon })

  app.use(createPinia())
  // Sesja musi istnieć przed pierwszą nawigacją: bramka tras i widoki (mapa)
  // czytają token od razu po reloadzie. Import dynamiczny trzyma api-client
  // poza grafem startowym (P-09, issue #168).
  const { useSessionStore } = await import('./stores/session')
  const session = useSessionStore()
  installAuthGuard(router, () => session)
  app.use(router)
  app.use(i18n)
  await yieldToMain()

  app.use(Quasar, {
    iconSet: pilgrimIconSet,
    config: quasarConfig,
    // Android WebView: `navigator.connection` nie ma addEventListener,
    // więc AppNetwork wywala instalację. W Cordovie stan sieci czyta
    // useNetworkStatus z cordova-plugin-network-information po `deviceready`.
    plugins: isCordova ? {} : { AppNetwork },
  })

  // Motyw i rozmiar tekstu startują z preferencji użytkownika, nie z domyślnych.
  const ui = useUiStore()
  Dark.set(ui.dark)
  ui.applyTextScale()
  await yieldToMain()

  app.mount('#app')

  idle(() => {
    // Pierwszy render mierzymy lokalnie - żadnej telemetrii (P-10, AGENTS.md § 5).
    measureFirstRender()
  })

  // Aktualizacja czeka na zgodę użytkownika - `skipWaiting` gwałciłaby pracę w trakcie (ADR-0005 § 5).
  scheduleServiceWorker()
}

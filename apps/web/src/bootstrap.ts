/**
 * Start aplikacji pielgrzyma - Quasar, router, i18n, Pinia (ADR-0015).
 *
 * Ładowany dynamicznie z `main.ts` PO pierwszym malowaniu app shellu,
 * dzięki czemu pierwszy render nie czeka na parsowanie i wykonanie
 * ~180 kB gzip JS (P-09/P-10, ADR-0005 § 1).
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { Dark, Notify, Quasar } from 'quasar'
import { registerServiceWorker } from './pwa/registerServiceWorker'

import './quasar-styles.sass'
import './assets/fonts/fonts.css'

import router from './router'
import i18n from './i18n'
import { ordinariatBrand, ordinariatNotify } from './quasar-brand'
import { mapPilgrimIcon, pilgrimIconSet } from './icon-set'
import App from './App.vue'
import { applyEarlyPrefs } from './app/plugins/earlyTheme'
import { measureFirstRender } from './app/performance/firstRender'
import { useUiStore } from './stores/ui'

export const bootstrap = (): void => {
  // Motyw i skala tekstu przed jakimkolwiek renderem (P-09).
  applyEarlyPrefs()

  const app = createApp(App)

  // `iconMapFn` czyta Quasar z `config` w runtime, ale brak go w typach
  // `QuasarUIConfiguration` - dokładamy bez rzutowania typu.
  const quasarConfig = {
    brand: ordinariatBrand,
    notify: ordinariatNotify,
  }
  Object.assign(quasarConfig, { iconMapFn: mapPilgrimIcon })

  app.use(createPinia())
  app.use(router)
  app.use(i18n)
  app.use(Quasar, {
    plugins: { Notify },
    iconSet: pilgrimIconSet,
    config: quasarConfig,
  })

  // Motyw i rozmiar tekstu startują z preferencji użytkownika, nie z domyślnych.
  const ui = useUiStore()
  Dark.set(ui.dark)
  ui.applyTextScale()

  app.mount('#app')

  // Prace niekrytyczne po pierwszym renderze - nie wydłużają zadania startowego.
  const idle = (fn: () => void): void => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(fn, { timeout: 2000 })
    } else {
      window.setTimeout(fn, 0)
    }
  }

  idle(() => {
    // Pierwszy render mierzymy lokalnie - żadnej telemetrii (P-10, AGENTS.md § 5).
    measureFirstRender()
    // Aktualizacja czeka na zgodę użytkownika (ADR-0005 § 5).
    void registerServiceWorker()
  })
}

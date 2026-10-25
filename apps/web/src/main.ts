/**
 * Punkt wejścia aplikacji pielgrzyma - Quasar, router, i18n, Pinia (ADR-0015).
 *
 * Kolejność importów CSS ma znaczenia: styl Quasara musi wejść przed fonty
 * aplikacji, a font Poppins ładujemy lokalnie z @fontsource (offline-first).
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { Dark, Dialog, Loading, Notify, Quasar } from 'quasar'
import iconSet from 'quasar/icon-set/mdi-v7'

import '@quasar/extras/mdi-v7/mdi-v7.css'
import 'quasar/src/css/index.sass'
// Tylko podzbiory potrzebne aplikacji: polskie znaki (latin-ext) i podstawowy
// latin. Pełny pakiet @fontsource ciągnie też devanagari i puchnie o ~600 kB.
import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-ext-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-ext-500.css'
import '@fontsource/poppins/latin-600.css'
import '@fontsource/poppins/latin-ext-600.css'
import '@fontsource/poppins/latin-700.css'
import '@fontsource/poppins/latin-ext-700.css'

import App from './App.vue'
import router from './router'
import i18n from './i18n'
import { ordinariatBrand, ordinariatNotify } from './quasar-brand'
import { registerServiceWorker } from './pwa/registerServiceWorker'
import { useSessionStore } from './stores/session'
import { useUiStore } from './stores/ui'

const app = createApp(App)

app.use(createPinia())
app.use(router)
app.use(i18n)
app.use(Quasar, {
  plugins: { Notify, Dialog, Loading },
  iconSet,
  config: {
    brand: ordinariatBrand,
    notify: ordinariatNotify,
  },
})

// Motyw i rozmiar tekstu startują z preferencji użytkownika, nie z domyślnych.
const ui = useUiStore()
Dark.set(ui.dark)
ui.applyTextScale()

// Sesja odtwarza się z localStorage (token OTP), zanim widoki poproszą o dane.
useSessionStore().restore()

app.mount('#app')

// Aktualizacja czeka na zgodę użytkownika - `skipWaiting` gwałtłaby pracę w trakcie (ADR-0005 § 5).
void registerServiceWorker()

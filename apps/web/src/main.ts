/**
 * Punkt wejścia aplikacji pielgrzyma - Quasar, router, i18n, Pinia (ADR-0015).
 *
 * Kolejność importów CSS ma znaczenia: styl Quasara musi wejść przed fonty
 * aplikacji, a font Poppins ładujemy lokalnie z @fontsource (offline-first).
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { Dialog, Loading, Notify, Quasar } from 'quasar'
import iconSet from 'quasar/icon-set/mdi-v7'
import { ordinariatBrand, ordinariatNotifyOptions } from '@ordynariat/ui'
import { registerSW } from 'virtual:pwa-register'

import '@quasar/extras/mdi-v7/mdi-v7.css'
import 'quasar/src/css/index.sass'
import '@ordynariat/ui/styles/quasar-surfaces.css'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'

import App from './App.vue'
import router from './router'
import i18n from './i18n'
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
    notify: ordinariatNotifyOptions,
  },
})

// Motyw i rozmiar tekstu startują z preferencji użytkownika, nie z domyślnych.
// applyTheme ustawia też paletę wariantu (jasna/ciemna) - samo Dark.set nie
// przenosi kolorów marki na zmienne CSS.
const ui = useUiStore()
ui.applyTheme()
ui.applyTextScale()

// Sesja odtwarza się z localStorage (token OTP), zanim widoki poproszą o dane.
useSessionStore().restore()

app.mount('#app')

// Aktualizacja czeka na zgodę użytkownika - `skipWaiting` gwałtłaby pracę w trakcie (ADR-0005 § 5).
registerSW({
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent('app:update-available'))
  },
})

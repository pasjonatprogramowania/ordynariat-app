/**
 * Punkt wejścia panelu organizatora - Quasar, router, i18n, Pinia (ADR-0015).
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { Dialog, Loading, Notify, Quasar } from 'quasar'
import iconSet from 'quasar/icon-set/mdi-v7'

import '@quasar/extras/mdi-v7/mdi-v7.css'
import 'quasar/src/css/index.sass'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'

import App from './App.vue'
import router from './router'
import i18n from './i18n'
import { ordinariatBrand, ordinariatNotifyOptions } from '@ordynariat/ui'
import { useAdminSessionStore } from './stores/adminSession'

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

// Sesja odtwarza się z localStorage, zanim widoki poproszą o dane.
useAdminSessionStore().restore()

app.mount('#app')

/**
 * Punkt wejścia panelu organizatora - Quasar, router, i18n, Pinia (ADR-0015).
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { Dialog, Loading, Notify, Quasar } from 'quasar'
import iconSet from 'quasar/icon-set/mdi-v7'
import { installCordovaLinkHandler } from '@ordynariat/shared/cordova'

import '@quasar/extras/mdi-v7/mdi-v7.css'
import 'quasar/src/css/index.sass'
import '@ordynariat/ui/styles/quasar-surfaces.css'
import '@ordynariat/ui/styles/utd-admin-bar.scss'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'

import App from './App.vue'
import router from './router'
import { createUnauthorizedHandler } from './router/unauthorized'
import i18n from './i18n'
import { ordinariatBrand, ordinariatNotifyOptions } from '@ordynariat/ui'
import { adminClient, useAdminSessionStore } from './stores/adminSession'
import { applyAdminTextScale, applyAdminTheme, readAdminPrefs } from './utils/uiPrefs'

// Panel jest pakowany do APK pod /admin/index.html — ten sam mostek linków
// zewnętrznych co aplikacja pielgrzyma (A-03).
installCordovaLinkHandler()

const prefs = readAdminPrefs()
if (prefs) applyAdminTextScale(prefs.fontScale)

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

if (prefs) applyAdminTheme(prefs.dark)

// Sesja odtwarza się z localStorage, zanim widoki poproszą o dane.
const adminSession = useAdminSessionStore()
adminSession.restore()

// Pierwsze 401 kończy sesję i wraca na logowanie raz, nawet przy kilku żądaniach.
adminClient.onUnauthorized = createUnauthorizedHandler({
  logout: () => adminSession.handleUnauthorized(),
  isLoginRoute: () => router.currentRoute.value.name === 'admin-login',
  currentPath: () => router.currentRoute.value.fullPath,
  replace: (location) => router.replace(location),
})

app.mount('#app')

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

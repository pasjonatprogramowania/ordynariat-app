import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router.js'
import './style.css'
import { useLibraryStore } from './stores/library.js'
import { usePrefsStore } from './stores/prefs.js'

const pinia = createPinia()
const app = createApp(App)
app.use(pinia)
app.use(router)
app.mount('#app')

// Start: preferencje od razu, dane z cache od razu, API tylko odświeża w tle.
usePrefsStore(pinia).apply()
useLibraryStore(pinia).refresh()

// SW tylko na prodzie — w dev serwowałby nieaktualne moduły Vite bez hasha.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})

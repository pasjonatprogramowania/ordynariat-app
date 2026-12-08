/**
 * Trasy aplikacji pielgrzyma - wykaz z ADR-0007 § 7.
 * Kontekst pielgrzymki NIE jest segmentem ścieżki (jest w store i localStorage).
 */
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'

const routes = [
  { path: '/', redirect: '/plan' },
  {
    path: '/plan',
    name: 'plan',
    component: () => import('@/views/PlanView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/plan/:slug',
    name: 'plan-event',
    component: () => import('@/views/EventView.vue'),
    meta: { requiresAuth: true, knowledge: false },
  },
  { path: '/modlitwy', name: 'modlitwy', component: () => import('@/views/PrayersView.vue') },
  {
    path: '/modlitwy/:slug',
    name: 'modlitwa',
    component: () => import('@/views/PrayerView.vue'),
    meta: { knowledge: false },
  },
  { path: '/spiewnik', name: 'spiewnik', component: () => import('@/views/SongbookView.vue') },
  {
    path: '/spiewnik/:slug',
    name: 'utwor',
    component: () => import('@/views/SongView.vue'),
    meta: { knowledge: false },
  },
  {
    path: '/mapa',
    name: 'mapa',
    component: () => import('@/views/MapView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/mapa/punkty',
    name: 'mapa-punkty',
    component: () => import('@/views/SavedPointsView.vue'),
    meta: { requiresAuth: true, knowledge: false },
  },
  {
    path: '/chat',
    name: 'chat',
    component: () => import('@/views/ChatListView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/chat/:roomId',
    name: 'chat-room',
    component: () => import('@/views/ChatRoomView.vue'),
    meta: { requiresAuth: true, knowledge: false },
  },
  {
    path: '/kontakt',
    name: 'kontakt',
    component: () => import('@/views/ContactView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/aktualnosci',
    name: 'aktualnosci',
    component: () => import('@/views/NewsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/dokumenty',
    name: 'dokumenty',
    component: () => import('@/views/DocumentsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/nagrania',
    name: 'nagrania',
    component: () => import('@/views/RecordingsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/dysk',
    name: 'dysk',
    component: () => import('@/views/DriveView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/tlumacz',
    name: 'tlumacz',
    component: () => import('@/views/TranslatorView.vue'),
  },
  {
    path: '/msza',
    name: 'msza',
    component: () => import('@/views/LiveMassView.vue'),
  },
  {
    path: '/msza',
    name: 'msza',
    component: () => import('@/views/LiveMassView.vue'),
  },
  {
    path: '/asystent',
    name: 'asystent',
    component: () => import('@/views/AssistantView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/zapisane-offline',
    name: 'zapisane-offline',
    component: () => import('@/views/OfflineSavedView.vue'),
  },
  {
    path: '/zainstaluj',
    name: 'zainstaluj',
    component: () => import('@/views/InstallView.vue'),
  },
  {
    path: '/opinia-anonimowa',
    name: 'opinia-anonimowa',
    component: () => import('@/views/AnonymousFeedbackView.vue'),
    meta: { requiresAuth: true },
  },
  { path: '/ustawienia', name: 'ustawienia', component: () => import('@/views/SettingsView.vue') },
  {
    path: '/logowanie',
    name: 'logowanie',
    component: () => import('@/views/LoginView.vue'),
    meta: { guestOnly: true },
  },
  {
    path: '/logowanie/kod',
    name: 'logowanie-kod',
    component: () => import('@/views/OtpCodeView.vue'),
    meta: { guestOnly: true, knowledge: false },
  },
  {
    path: '/zapis',
    name: 'zapis',
    component: () => import('@/views/SignupView.vue'),
  },
  {
    path: '/moje-konto',
    name: 'moje-konto',
    component: () => import('@/views/AccountView.vue'),
    meta: { requiresAuth: true },
  },
  // Nieznana trasa ma własny widok - nie cicha zmiana adresu na `/` (ADR-0007 § 9).
  {
    path: '/:pathMatch(.*)*',
    name: 'nie-znaleziono',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { knowledge: false },
  },
]

/**
 * Cordova ładuje aplikację z `http://localhost/` (`scheme` i `hostname`
 * w `src-cordova/config.xml`), gdzie history mode nie przeżywa reloadu ani
 * deep-linku. Build mobilny ustawia `VITE_ROUTER_MODE=hash`; PWA i web
 * pozostają przy history mode (ADR-0007, ADR-0032). Produkcja używa HTTPS
 * i `scheme=https` (ADR-0033 pkt 6).
 */
const history =
  import.meta.env.VITE_ROUTER_MODE === 'hash'
    ? createWebHashHistory()
    : createWebHistory(import.meta.env.BASE_URL)

export const router = createRouter({
  history,
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

export default router

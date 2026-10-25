/**
 * Tabela tras panelu (E3-01 + Z-12) - osobny moduł, żeby testy mogły ją
 * sprawdzać bez tworzenia instancji routera (node, bez DOM).
 *
 * `contextParam: 'id'` oznacza trasę, w której `:id` to identyfikator
 * pielgrzymki - tylko takie trasy ustawiają kontekst z adresu (E3-03 § 7).
 * Trasa `/uczestnicy/:id` ma `:id` uczestnika i NIE zmienia kontekstu.
 */
import type { RouteRecordRaw } from 'vue-router'

export const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/pielgrzymki' },
  {
    path: '/logowanie',
    name: 'admin-login',
    component: () => import('@/views/LoginView.vue'),
    meta: { titleKey: 'auth.title', guestOnly: true },
  },
  {
    path: '/logowanie/kod',
    name: 'admin-otp',
    component: () => import('@/views/OtpView.vue'),
    meta: { titleKey: 'auth.title', guestOnly: true },
  },
  {
    path: '/brak-dostepu',
    name: 'admin-no-access',
    component: () => import('@/views/NoAccessView.vue'),
    meta: { titleKey: 'auth.notAdmin' },
  },
  {
    path: '/pielgrzymki',
    name: 'admin-pilgrimages',
    component: () => import('@/views/PilgrimagesView.vue'),
    meta: { titleKey: 'pilgrimages.title', requiresAdmin: true },
  },
  {
    path: '/pielgrzymki/:id',
    name: 'admin-pilgrimage',
    component: () => import('@/views/PilgrimageDetailView.vue'),
    meta: { titleKey: 'pilgrimages.detailTitle', requiresAdmin: true, contextParam: 'id' },
  },
  {
    path: '/pielgrzymki/:id/uczestnicy',
    name: 'admin-participants',
    component: () => import('@/views/ParticipantsView.vue'),
    meta: {
      titleKey: 'participants.title',
      requiresAdmin: true,
      requiresContext: true,
      contextParam: 'id',
    },
  },
  {
    path: '/uczestnicy/:id',
    name: 'admin-participant',
    component: () => import('@/views/ParticipantDetailView.vue'),
    meta: { titleKey: 'participants.detailTitle', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/grupy',
    name: 'admin-groups',
    component: () => import('@/views/GroupsView.vue'),
    meta: { titleKey: 'groups.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/piesni',
    name: 'admin-songs',
    component: () => import('@/views/SongsView.vue'),
    meta: { titleKey: 'songs.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/modlitwy',
    name: 'admin-prayers',
    component: () => import('@/views/PrayersView.vue'),
    meta: { titleKey: 'prayers.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/plan',
    name: 'admin-plan',
    component: () => import('@/views/PlanAdminView.vue'),
    meta: { titleKey: 'plan.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/punkty',
    name: 'admin-map-points',
    component: () => import('@/views/MapPointsView.vue'),
    meta: { titleKey: 'mapPoints.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/uzytkownicy',
    name: 'admin-users',
    component: () => import('@/views/UsersView.vue'),
    meta: { titleKey: 'users.title', requiresAdmin: true },
  },
  {
    path: '/zgody',
    name: 'admin-consents',
    component: () => import('@/views/ConsentsView.vue'),
    meta: { titleKey: 'consents.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/wnioski',
    name: 'admin-data-requests',
    component: () => import('@/views/DataRequestsView.vue'),
    meta: { titleKey: 'dataRequests.title', requiresAdmin: true, requiresContext: true },
  },
  {
    path: '/log-dostepu',
    name: 'admin-access-log',
    component: () => import('@/views/AccessLogView.vue'),
    meta: { titleKey: 'accessLog.title', requiresAdmin: true },
  },
  {
    path: '/statystyki',
    name: 'admin-statistics',
    component: () => import('@/views/SystemStatusView.vue'),
    meta: { titleKey: 'status.title', requiresAdmin: true },
  },
  // Nieznana trasa ma własny widok - bez cichego przekierowania (ADR-0007 § 9).
  {
    path: '/:pathMatch(.*)*',
    name: 'admin-not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { titleKey: 'notFound.title' },
  },
]

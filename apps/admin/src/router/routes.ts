/**
 * Tabela tras panelu - osobny moduł, żeby testy mogły ją sprawdzać
 * bez tworzenia instancji routera (node, bez DOM).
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
    path: '/pielgrzymki/:id/uczestnicy',
    name: 'admin-participants',
    component: () => import('@/views/ParticipantsView.vue'),
    meta: {
      titleKey: 'participants.title',
      requiresAdmin: true,
      requiresContext: true,
    },
  },
  {
    path: '/pielgrzymki/:id/uczestnicy/:participantId',
    name: 'admin-participant-detail',
    component: () => import('@/views/ParticipantDetailView.vue'),
    meta: {
      titleKey: 'participants.detailTitle',
      requiresAdmin: true,
      requiresContext: true,
    },
  },
  // Nieznana trasa ma własny widok - bez cichego przekierowania (ADR-0007 § 9).
  {
    path: '/:pathMatch(.*)*',
    name: 'admin-not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { titleKey: 'notFound.title' },
  },
]

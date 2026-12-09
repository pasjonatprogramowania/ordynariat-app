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
    meta: { titleKey: 'auth.codeLabel', guestOnly: true, requiresPendingOtp: true },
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
    meta: {
      titleKey: 'pilgrimages.detail',
      requiresAdmin: true,
      contextFromParams: true,
    },
  },
  {
    path: '/pielgrzymki/:id/uczestnicy',
    name: 'admin-participants',
    component: () => import('@/views/ParticipantsView.vue'),
    meta: {
      titleKey: 'participants.title',
      requiresAdmin: true,
      requiresAdminContext: true,
      contextFromParams: true,
    },
  },
  {
    path: '/uczestnicy/:id',
    name: 'admin-participant',
    component: () => import('@/views/ParticipantDetailView.vue'),
    meta: {
      titleKey: 'participants.detail',
      requiresAdmin: true,
      requiresAdminContext: true,
    },
  },
  {
    path: '/grupy',
    name: 'admin-groups',
    component: () => import('@/views/GroupsView.vue'),
    meta: { titleKey: 'groups.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/piesni',
    name: 'admin-songs',
    component: () => import('@/views/SongsView.vue'),
    meta: { titleKey: 'songs.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/modlitwy',
    name: 'admin-prayers',
    component: () => import('@/views/PrayersView.vue'),
    meta: { titleKey: 'prayers.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/plan',
    name: 'admin-plan',
    component: () => import('@/views/PlanAdminView.vue'),
    meta: { titleKey: 'plan.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/punkty',
    name: 'admin-map-points',
    component: () => import('@/views/MapPointsView.vue'),
    meta: { titleKey: 'mapPoints.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/aktualnosci',
    name: 'admin-news',
    component: () => import('@/views/NewsView.vue'),
    meta: { titleKey: 'news.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/dokumenty',
    name: 'admin-documents',
    component: () => import('@/views/DocumentsView.vue'),
    meta: { titleKey: 'documents.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/nagrania',
    name: 'admin-recordings',
    component: () => import('@/views/RecordingsView.vue'),
    meta: { titleKey: 'recordings.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/dysk',
    name: 'admin-drive-links',
    component: () => import('@/views/DriveLinksView.vue'),
    meta: { titleKey: 'driveLinks.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/komunikacja',
    name: 'admin-chat',
    component: () => import('@/views/AdminChatListView.vue'),
    meta: { titleKey: 'chat.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/komunikacja/:roomId',
    name: 'admin-chat-room',
    component: () => import('@/views/AdminChatRoomView.vue'),
    meta: { titleKey: 'chat.roomTitle', requiresAdmin: true, requiresAdminContext: true },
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
    meta: { titleKey: 'consents.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/statystyki',
    name: 'admin-statistics',
    component: () => import('@/views/SystemStatusView.vue'),
    meta: { titleKey: 'status.title', requiresAdmin: true },
  },
  {
    path: '/ustawienia',
    name: 'admin-settings',
    component: () => import('@/views/SettingsView.vue'),
    meta: { titleKey: 'settings.title' },
  },
  {
    path: '/log-dostepu',
    name: 'admin-access-log',
    component: () => import('@/views/AccessLogView.vue'),
    meta: { titleKey: 'accessLog.title', requiresAdmin: true },
  },
  // Parytet z zakładkami pielgrzyma: dane w edycji (kontakt, zapis, opinie, konto).
  {
    path: '/kontakt',
    name: 'admin-contacts',
    component: () => import('@/views/ContactsView.vue'),
    meta: { titleKey: 'contacts.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/zapis',
    name: 'admin-signup',
    component: () => import('@/views/SignupAdminView.vue'),
    meta: { titleKey: 'signupAdmin.title', requiresAdmin: true, requiresAdminContext: true },
  },
  {
    path: '/opinie',
    name: 'admin-feedback',
    component: () => import('@/views/FeedbackAdminView.vue'),
    meta: { titleKey: 'feedbackAdmin.title', requiresAdmin: true, requiresFullAdmin: true },
  },
  {
    path: '/moje-konto',
    name: 'admin-account',
    component: () => import('@/views/AccountAdminView.vue'),
    meta: { titleKey: 'accountAdmin.title' },
  },
  // Funkcje urządzenia pielgrzyma: tylko podgląd opisu, bo działają na telefonie.
  {
    path: '/funkcje/msza',
    name: 'admin-feature-msza',
    component: () => import('@/views/DeviceFeatureView.vue'),
    props: () => ({ feature: 'msza' }),
    meta: { titleKey: 'features.msza.title' },
  },
  {
    path: '/funkcje/tlumacz',
    name: 'admin-feature-tlumacz',
    component: () => import('@/views/DeviceFeatureView.vue'),
    props: () => ({ feature: 'tlumacz' }),
    meta: { titleKey: 'features.tlumacz.title' },
  },
  {
    path: '/funkcje/zapisane-offline',
    name: 'admin-feature-zapisane-offline',
    component: () => import('@/views/DeviceFeatureView.vue'),
    props: () => ({ feature: 'zapisane-offline' }),
    meta: { titleKey: 'features.zapisaneOffline.title' },
  },
  {
    path: '/funkcje/asystent',
    name: 'admin-feature-asystent',
    component: () => import('@/views/DeviceFeatureView.vue'),
    props: () => ({ feature: 'asystent' }),
    meta: { titleKey: 'features.asystent.title' },
  },
  // Nieznana trasa ma własny widok - bez cichego przekierowania (ADR-0007 § 9).
  {
    path: '/:pathMatch(.*)*',
    name: 'admin-not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { titleKey: 'notFound.title' },
  },
]

/**
 * Strategie Workbox dla żądań API (ADR-0005 § 2, ADR-0010 § 6).
 *
 * Zasada: każda nowa kolekcja MUSI być jawnie przypisana do jednej z grup -
 * cache'owalna konfiguracja (NetworkFirst 2 s) albo dane osobowe (NetworkOnly).
 * Brak wpisu = brak cache, nigdy „domyślne cache-first".
 *
 * Ten plik jest importowany przez `vite.config.ts` i przez testy, więc
 * konfiguracja jest sprawdzana bez budowania aplikacji.
 */
import type { RuntimeCaching } from 'workbox-build'

/** Kolekcje treści publicznych - wolno pokazać je z cache bez sieci. */
export const CACHEABLE_COLLECTIONS = [
  'pilgrimages',
  'plan_days',
  'events',
  'songs',
  'prayers',
  'map_points',
  'map_routes',
  'groups',
  'news',
  'pilgrimage_documents',
] as const

/** Kolekcje wymagające logowania - NIGDY nie trafiają do Cache Storage (issue #186). */
export const PERSONAL_COLLECTIONS = [
  'users',
  'people',
  'participants',
  'favorites',
  'user_points',
  'push_subscriptions',
  'consents',
  'email_messages',
  'access_logs',
  'data_requests',
  'chat_rooms',
  'chat_messages',
  'chat_reactions',
  'chat_polls',
  'chat_poll_votes',
  'chat_pins',
  'chat_room_prefs',
  'chat_push_outbox',
  'chat_attendance_checks',
  'chat_attendance_entries',
] as const

/** Prefiks cache API - wylogowanie usuwa wszystkie wersje, nie tylko bieżącą. */
export const API_CACHE_PREFIX = 'ordynariat-api-'

export const CACHE_NAMES = {
  api: `${API_CACHE_PREFIX}v1`,
  fonts: 'ordynariat-fonts-v1',
} as const

/* Zmiana nazwy cache przy zmianie kontraktu API unieważnia stare odpowiedzi. */
export const API_CACHE_NAME = CACHE_NAMES.api

/**
 * Usuwa z Cache Storage wyłącznie cache API (issue #186). Precache aplikacji
 * i fonty zostają, więc offline-first działa dalej po wylogowaniu.
 */
export async function clearApiCaches(): Promise<void> {
  if (typeof caches === 'undefined') return
  const names = await caches.keys()
  await Promise.all(
    names.filter((name) => name.startsWith(API_CACHE_PREFIX)).map((name) => caches.delete(name)),
  )
}

const collectionPattern = (collections: readonly string[]): RegExp =>
  new RegExp(`/api/collections/(?:${collections.join('|')})(?:/|$)`)

export const CACHEABLE_API_PATTERN = collectionPattern(CACHEABLE_COLLECTIONS)
export const PERSONAL_API_PATTERN = collectionPattern(PERSONAL_COLLECTIONS)

/** Ścieżki uwierzytelniania i endpointy /api/ordynariat - nigdy nie idą do cache. */
export const AUTH_API_PATTERN =
  /\/api\/(?:ordynariat(?:\/|$)|collections\/users\/(?:auth-with-otp|request-otp|auth-refresh)(?:\/|$))/

const WRITE_METHODS = ['POST', 'PATCH', 'PUT', 'DELETE'] as const

const writeRules: RuntimeCaching[] = WRITE_METHODS.map((method) => ({
  urlPattern: /\/api\//,
  method,
  handler: 'NetworkOnly',
}))

export const runtimeCachingOptions: RuntimeCaching[] = [
  // 1. Uwierzytelnianie przed regułą kolekcji `users` - kolejność ma znaczenie.
  {
    urlPattern: AUTH_API_PATTERN,
    handler: 'NetworkOnly',
  },
  // 2. Dane osobowe: brak cache, nawet przy słabym łączu (ADR-0010 § 6).
  {
    urlPattern: PERSONAL_API_PATTERN,
    handler: 'NetworkOnly',
  },
  // 3. Zapis nigdy nie jest cache'owany - jawne reguły dokumentują decyzję.
  ...writeRules,
  // 4. Konfiguracja pielgrzymki: sieć do 2 s, potem odpowiedź z cache.
  {
    urlPattern: CACHEABLE_API_PATTERN,
    handler: 'NetworkFirst',
    options: {
      networkTimeoutSeconds: 2,
      cacheName: CACHE_NAMES.api,
      expiration: { maxEntries: 200, maxAgeSeconds: 7 * 24 * 60 * 60 },
      cacheableResponse: { statuses: [200] },
    },
  },
  // 5. Fonty i ikony są niezmienne (hash w nazwie) - CacheFirst.
  {
    urlPattern: ({ request }) => request.destination === 'font',
    handler: 'CacheFirst',
    options: {
      cacheName: CACHE_NAMES.fonts,
      expiration: { maxEntries: 30, maxAgeSeconds: 365 * 24 * 60 * 60 },
      cacheableResponse: { statuses: [200] },
    },
  },
]

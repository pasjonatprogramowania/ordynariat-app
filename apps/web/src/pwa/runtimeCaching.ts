/**
 * Strategie Workbox dla żądań API (ADR-0005 § 2, ADR-0010 § 6).
 *
 * Zasada: każda nowa kolekcja MUSI być jawnie przypisana do jednej z grup -
 * cache'owalna konfiguracja (NetworkFirst 3 s) albo dane osobowe (NetworkOnly).
 * Brak wpisu = brak cache, nigdy „domyślne cache-first".
 *
 * Ten plik jest importowany przez `vite.config.ts` i przez testy, więc
 * konfiguracja jest sprawdzana bez budowania aplikacji.
 */
import type { RuntimeCaching } from 'workbox-build'

/** Kolekcje treści publicznych - wolno pokazać je z cache bez sieci. */
export const CACHEABLE_COLLECTIONS = [
  'songs',
  'prayers',
  'plan_days',
  'events',
  'map_points',
  'news',
  'documents',
  'contact_persons',
  'pilgrimages',
  'groups',
] as const

/** Kolekcje z danymi osobowymi - NIGDY nie trafiają do Cache Storage. */
export const PERSONAL_COLLECTIONS = [
  'participants',
  'users',
  'consents',
  'access_logs',
  'favorites',
  'user_points',
  'push_subscriptions',
  'email_messages',
] as const

export const CACHE_NAMES = {
  api: 'ordynariat-api-v1',
  fonts: 'ordynariat-fonts-v1',
} as const

/* Zmiana nazwy cache przy zmianie kontraktu API unieważnia stare odpowiedzi. */
export const API_CACHE_NAME = CACHE_NAMES.api

const collectionPattern = (collections: readonly string[]): RegExp =>
  new RegExp(`/api/collections/(?:${collections.join('|')})(?:/|$)`)

export const CACHEABLE_API_PATTERN = collectionPattern(CACHEABLE_COLLECTIONS)
export const PERSONAL_API_PATTERN = collectionPattern(PERSONAL_COLLECTIONS)

/** Ścieżki uwierzytelniania - kod OTP i tokeny nigdy nie idą do cache. */
export const AUTH_API_PATTERN =
  /\/api\/collections\/users\/(?:auth-with-otp|request-otp|auth-refresh)(?:\/|$)/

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
  // 4. Konfiguracja pielgrzymki: sieć do 3 s, potem odpowiedź z cache.
  {
    urlPattern: CACHEABLE_API_PATTERN,
    handler: 'NetworkFirst',
    options: {
      networkTimeoutSeconds: 3,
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

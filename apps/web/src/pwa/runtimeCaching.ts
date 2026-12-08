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
// Osobne wejście pakietu: Service Worker nie wciąga klienta PocketBase (issue #251).
import { API_CACHE_PREFIX, clearApiCaches } from '@ordynariat/api-client/api-caches'

export { API_CACHE_PREFIX, clearApiCaches }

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
  'drive_links',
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

export const CACHE_NAMES = {
  api: `${API_CACHE_PREFIX}v1`,
  fonts: 'ordynariat-fonts-v1',
  onnxRuntime: 'ordynariat-onnx-runtime-v1',
  /** Pobrane nagrania audio (ADR-0069). Zgodne z `RECORDINGS_CACHE` w `features/recordings`. */
  recordingsAudio: 'recordings-audio',
} as const

/**
 * Audio nagrań (ADR-0069): tylko pliki wynikowe `recordings.audio`.
 * Oryginał w `recording_sources` ma inną ścieżkę i nigdy nie trafia do cache.
 */
export const RECORDINGS_AUDIO_PATTERN = /\/api\/files\/recordings\//

/** Same-origin chunki workera i runtime WASM tłumacza offline (ADR-0059). */
export const ONNX_RUNTIME_ASSET_PATTERN =
  /\/assets\/(?:vendor-onnx|localTranslator\.worker|ort-wasm|liteparse_wasm)[^/]*\.(?:js|mjs|wasm)$/

/* Zmiana nazwy cache przy zmianie kontraktu API unieważnia stare odpowiedzi. */
export const API_CACHE_NAME = CACHE_NAMES.api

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
  // 4b. Audio nagrań (ADR-0069): CacheFirst z wycinaniem zakresów Range, żeby
  // odtwarzanie offline z pełnego pliku działało. Bez ExpirationPlugin - usuwa
  // pielgrzym przyciskiem, a nie po czasie.
  {
    urlPattern: RECORDINGS_AUDIO_PATTERN,
    handler: 'CacheFirst',
    options: {
      cacheName: CACHE_NAMES.recordingsAudio,
      rangeRequests: true,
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
  // 6. Leniwy worker i runtime WASM tłumacza offline (ADR-0059): poza precache
  // startowym, ale zapisywane w CacheFirst przy pierwszym odwiedzeniu /tlumacz.
  {
    urlPattern: ({ url, sameOrigin }) => sameOrigin && ONNX_RUNTIME_ASSET_PATTERN.test(url.pathname),
    handler: 'CacheFirst',
    options: {
      cacheName: CACHE_NAMES.onnxRuntime,
      expiration: { maxEntries: 20, maxAgeSeconds: 90 * 24 * 60 * 60 },
      cacheableResponse: { statuses: [200] },
    },
  },
]

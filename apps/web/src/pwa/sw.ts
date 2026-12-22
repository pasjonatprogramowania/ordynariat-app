/**
 * Źródło service workera dla trybu `injectManifest` (ADR-0012 § 8).
 *
 * Zawiera reguły runtime caching z `P-03` (bez zmian funkcjonalnych) oraz
 * handlery `push` i `notificationclick` (E5, C-03).
 *
 * WAŻNE dla testów: import tego modułu w Vitest nie może mieć efektów
 * ubocznych (brak `self.registration`). Cała rejestracja Workboxa i listenerów
 * dzieje się wyłącznie za gardem `isServiceWorkerScope`, a logika powiadomień
 * to czyste funkcje `handlePush` / `handleNotificationClick`.
 *
 * `self.__WB_MANIFEST` jest podmieniany przez `injectManifest` na literał tablicy
 * w czasie builda - w działającym SW nie istnieje jako właściwość `self`, więc
 * nie wolno na nim opierać warunku uruchomienia precache.
 */
/// <reference lib="webworker" />
declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst, NetworkFirst, NetworkOnly } from 'workbox-strategies'
import { CacheableResponsePlugin } from 'workbox-cacheable-response'
import { ExpirationPlugin } from 'workbox-expiration'
import { RangeRequestsPlugin } from 'workbox-range-requests'
import { decryptMessage } from '@ordynariat/shared'
import { runtimeCachingOptions } from './runtimeCaching'

/** Ładunek powiadomienia o zmianie planu (ADR-0012 § 11) - bez danych osobowych. */
export interface PushPayload {
  title: string
  body: string
  url: string
  tag: string
}

/** Powiadomienie zapasowe - uszkodzony ładunek nigdy nie rzuca wyjątku. */
export const FALLBACK_PUSH_PAYLOAD: PushPayload = {
  title: 'Zmiana planu',
  body: 'Plan pielgrzymki uległ zmianie.',
  url: '/plan',
  tag: 'plan',
}

/** Minimalny kształt zdarzenia `push` - tyle wystarczy handlerowi i testom. */
export interface PushEventLike {
  data?: { text: () => string } | null
  waitUntil: (promise: Promise<unknown>) => void
}

/** Minimalny kształt zdarzenia `notificationclick`. */
export interface NotificationClickEventLike {
  notification: {
    close: () => void
    data?: { url?: unknown } | null
  }
  waitUntil: (promise: Promise<unknown>) => void
}

/**
 * Parsuje tekst ładunku push. Nie rzuca nigdy - przy braku danych albo
 * uszkodzonym JSON zwraca powiadomienie zapasowe; brakujące pola też
 * uzupełnia wartościami zapasowymi.
 */
export const parsePushPayload = (text: string | null | undefined): PushPayload => {
  if (!text) return { ...FALLBACK_PUSH_PAYLOAD }
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return { ...FALLBACK_PUSH_PAYLOAD }
    const record = parsed as Record<string, unknown>
    const pick = (key: keyof PushPayload): string => {
      const value = record[key]
      return typeof value === 'string' && value.length > 0 ? value : FALLBACK_PUSH_PAYLOAD[key]
    }
    return { title: pick('title'), body: pick('body'), url: pick('url'), tag: pick('tag') }
  } catch {
    return { ...FALLBACK_PUSH_PAYLOAD }
  }
}

/** Źródło kluczy pokoju dla podglądu wzmianki (testy podstawiają własne). */
export interface PushDeps {
  getRoomKey: (user: string, room: string, version: number) => Promise<CryptoKey | null>
}

const PREVIEW_MAX = 80

/** Ten sam magazyn co `createIndexedDbKeyStore` (ADR-0060): klucz `rk|user|room|version`. */
const readRoomKeyFromIdb = (user: string, room: string, version: number): Promise<CryptoKey | null> =>
  new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    const req = indexedDB.open('ordynariat-chat-keys', 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('keys')) req.result.createObjectStore('keys')
    }
    req.onerror = () => resolve(null)
    req.onsuccess = () => {
      const db = req.result
      try {
        const get = db
          .transaction('keys', 'readonly')
          .objectStore('keys')
          .get(`rk|${user}|${room}|${version}`)
        get.onsuccess = () => {
          db.close()
          resolve(get.result instanceof CryptoKey ? get.result : null)
        }
        get.onerror = () => {
          db.close()
          resolve(null)
        }
      } catch {
        db.close()
        resolve(null)
      }
    }
  })

const defaultPushDeps: PushDeps = { getRoomKey: readRoomKeyFromIdb }

/**
 * ADR-0063 pkt 4: wzmianka niesie szyfrogram podglądu. Odszyfrowujemy go kluczem pokoju zapisanym
 * na tym urządzeniu; brak klucza lub błąd = `null` (zostaje tekst ogólny z ładunku). Nigdy nie rzuca.
 */
export const decryptPushPreview = async (text: string | null, deps: PushDeps): Promise<string | null> => {
  try {
    if (!text) return null
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return null
    const e2ee = (parsed as Record<string, unknown>).e2ee
    if (typeof e2ee !== 'object' || e2ee === null) return null
    const f = e2ee as Record<string, unknown>
    const str = (k: string): string => (typeof f[k] === 'string' ? (f[k] as string) : '')
    const version = typeof f.version === 'number' ? f.version : 0
    if (!str('user') || !str('room') || !str('ciphertext') || !str('iv') || version < 1) return null
    const key = await deps.getRoomKey(str('user'), str('room'), version)
    if (!key) return null
    const plain = (
      await decryptMessage(
        key,
        { ciphertext: str('ciphertext'), iv: str('iv') },
        { room: str('room'), version, author: str('author') },
      )
    ).trim()
    if (!plain) return null
    // Cięcie po punktach kodowych, nie jednostkach UTF-16 (emoji nie rozpada się na pół).
    const chars = Array.from(plain)
    return chars.length > PREVIEW_MAX ? chars.slice(0, PREVIEW_MAX - 1).join('') + '…' : plain
  } catch {
    return null
  }
}

const serviceWorkerScope = (): ServiceWorkerGlobalScope | null => {
  if (typeof self === 'undefined') return null
  if (!('registration' in self)) return null
  return self
}

/**
 * Handler zdarzenia `push` - pokazuje powiadomienie systemowe.
 * Nigdy nie rzuca wyjątku (uszkodzony ładunek daje tekst zapasowy).
 */
export const handlePush = async (event: PushEventLike, deps: PushDeps = defaultPushDeps): Promise<void> => {
  let payload: PushPayload
  let text: string | null = null
  try {
    text = event.data?.text() ?? null
    payload = parsePushPayload(text)
  } catch {
    payload = { ...FALLBACK_PUSH_PAYLOAD }
  }
  const scope = serviceWorkerScope()
  // waitUntil musi zostać wywołane synchronicznie; odszyfrowanie dzieje się wewnątrz obietnicy.
  const shown = (async () => {
    const preview = await decryptPushPreview(text, deps)
    if (!scope) return
    await scope.registration.showNotification(payload.title, {
      body: preview ?? payload.body,
      tag: payload.tag,
      data: { url: payload.url },
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
    })
  })()
  event.waitUntil(shown)
  await shown.catch(() => undefined)
}

/** Handler kliknięcia w powiadomienie - otwiera ekran planu i zamyka notyfikację. */
export const handleNotificationClick = async (event: NotificationClickEventLike): Promise<void> => {
  event.notification.close()
  const rawUrl = event.notification.data?.url
  const url = typeof rawUrl === 'string' && rawUrl.length > 0 ? rawUrl : '/plan'
  const scope = serviceWorkerScope()
  // Na Androidzie każde `openWindow` tworzy nową kartę. Najpierw szukamy
  // istniejącego okna aplikacji (także niekontrolowanego przez ten SW).
  const matchAll =
    scope?.clients && typeof scope.clients.matchAll === 'function'
      ? scope.clients.matchAll.bind(scope.clients)
      : null
  const windows = matchAll ? await matchAll({ type: 'window', includeUncontrolled: true }) : []
  const existing = windows.find(
    (client) => client.url === url || client.url.endsWith(url) || client.url.includes(url),
  )
  if (existing) {
    event.waitUntil(existing.focus())
    return
  }
  const opened =
    scope?.clients?.openWindow !== undefined ? scope.clients.openWindow(url) : Promise.resolve(null)
  event.waitUntil(opened)
}

/**
 * Ścieżki wyłączone z SPA fallbacku: API, osobny panel `/admin/` i publiczne
 * PDF-y. Bez tego service worker aplikacji pielgrzyma przechwytywałby panel
 * organizatora i podgląd dokumentów, podstawiając własny index.html.
 */
export const NAVIGATION_DENYLIST: RegExp[] = [/^\/api\//, /^\/admin\//, /^\/documents\//]

type RuntimeCachingRule = (typeof runtimeCachingOptions)[number]

/** Buduje strategię Workboxa z reguły `runtimeCachingOptions` (ta sama semantyka co P-03). */
const buildStrategy = (rule: RuntimeCachingRule): NetworkFirst | NetworkOnly | CacheFirst => {
  const options = rule.options ?? {}
  const plugins: Array<
    | InstanceType<typeof ExpirationPlugin>
    | InstanceType<typeof CacheableResponsePlugin>
    | InstanceType<typeof RangeRequestsPlugin>
  > = []
  if (options.expiration) {
    plugins.push(
      new ExpirationPlugin({
        ...(options.expiration.maxEntries !== undefined ? { maxEntries: options.expiration.maxEntries } : {}),
        ...(options.expiration.maxAgeSeconds !== undefined
          ? { maxAgeSeconds: options.expiration.maxAgeSeconds }
          : {}),
      }),
    )
  }
  if (options.cacheableResponse) {
    plugins.push(new CacheableResponsePlugin({ statuses: options.cacheableResponse.statuses }))
  }
  // Odpowiedź 200 z cache zamieniana na 206 dla żądania Range (odtwarzacz audio).
  if (options.rangeRequests) {
    plugins.push(new RangeRequestsPlugin())
  }
  if (rule.handler === 'NetworkFirst') {
    return new NetworkFirst({
      ...(typeof options.networkTimeoutSeconds === 'number'
        ? { networkTimeoutSeconds: options.networkTimeoutSeconds }
        : {}),
      ...(typeof options.cacheName === 'string' ? { cacheName: options.cacheName } : {}),
      plugins,
    })
  }
  if (rule.handler === 'CacheFirst') {
    return new CacheFirst({
      ...(typeof options.cacheName === 'string' ? { cacheName: options.cacheName } : {}),
      plugins,
    })
  }
  return new NetworkOnly()
}

/**
 * Rejestracja Workboxa i listenerów - wyłącznie w prawdziwym service workerze.
 * W Vitest (`self` bez `registration`) ten blok się nie wykonuje, więc import
 * modułu nie ma efektów ubocznych.
 */
if (typeof self !== 'undefined' && 'registration' in self) {
  // Aktualizacja w tle: nowy SW przejmuje kontrolę bez pytania użytkownika.
  self.addEventListener('install', () => {
    void self.skipWaiting()
  })
  self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim())
  })
  precacheAndRoute(self.__WB_MANIFEST)
  cleanupOutdatedCaches()
  // SPA fallback offline (P-03/T-11): głęboki link bez sieci dostaje index.html.
  // API, panel organizatora i publiczne PDF-y mają własne odpowiedzi - SW nie
  // może podstawić im index.html aplikacji pielgrzyma.
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL('/index.html'), {
      denylist: NAVIGATION_DENYLIST,
    }),
  )
  for (const rule of runtimeCachingOptions) {
    const strategy = buildStrategy(rule)
    if (rule.method) {
      registerRoute(rule.urlPattern, strategy, rule.method)
    } else {
      registerRoute(rule.urlPattern, strategy)
    }
  }
  self.addEventListener('push', (event) => {
    void handlePush(event as unknown as PushEventLike)
  })
  self.addEventListener('notificationclick', (event) => {
    void handleNotificationClick(event as unknown as NotificationClickEventLike)
  })
}

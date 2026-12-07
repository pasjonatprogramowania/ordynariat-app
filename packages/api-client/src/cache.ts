/**
 * Cache w localStorage: dane są dostępne natychmiast, odświeżenie z API leci w tle
 * (stale-while-revalidate, ADR-0005 § 3). Brak localStorage (tryb prywatny) = brak cache.
 *
 * UWAGA (ADR-0005 pkt 2, ADR-0010 § 6): przez cache PRZECHODZĄ WYŁĄCZNIE treści
 * publiczne pielgrzymki (plan, pieśni, modlitwy, punkty mapy, grupy, pielgrzymki).
 * Wyjątek: `drive_links` to treść scope'owana po API; web dokłada do klucza id
 * użytkownika, więc cache jednego pielgrzyma nie jest czytany przez innego.
 * Dane osobowe (uczestnicy, ulubione, własne punkty, logi dostępu, token sesji)
 * NIGDY nie są cache'owane - repozytoria danych osobowych nie wołają `cachedResult`.
 *
 * Klucz cache ma postać `ordynariat:<aplikacja>:cache:v<CACHE_SCHEMA_VERSION>:<kolekcja>:<zakres>`
 * (ADR-0014 § 5.2, A-05) - aplikacja i wersja są w kluczu, więc panel admina
 * nie czyta ani nie kasuje cache pielgrzyma.
 */
import {
  CACHE_KEY_PREFIX,
  CACHE_SCHEMA_VERSION,
  CACHE_TTL_MS,
  cacheKeyPrefix,
  COLLECTIONS,
  type AppNamespace,
} from '@ordynariat/shared'
import type { Result } from '@ordynariat/shared'
import { ok } from './result.js'
import { isQuotaExceededError } from './storage.js'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const MINUTE = 60 * 1000

/** Czas życia wpisu per kolekcja (F-06 § 4). */
const TTL_MS: Record<string, number> = {
  [COLLECTIONS.pilgrimages]: 7 * DAY,
  [COLLECTIONS.groups]: 24 * HOUR,
  [COLLECTIONS.songs]: 24 * HOUR,
  [COLLECTIONS.prayers]: 24 * HOUR,
  [COLLECTIONS.planDays]: 6 * HOUR,
  [COLLECTIONS.events]: 6 * HOUR,
  // Aktualnosci i dokumenty zmieniaja sie w trakcie pielgrzymki (zmiana
  // zbiórki, regulamin) - 10 minut, inaczej pielgrzym widzi wczorajsza wersje.
  [COLLECTIONS.news]: 10 * MINUTE,
  [COLLECTIONS.pilgrimageDocuments]: 10 * MINUTE,
  // Linki dysku zmieniają się w trakcie pielgrzymki (nowa nuta, zmiana listy) - jak dokumenty.
  [COLLECTIONS.driveLinks]: 10 * MINUTE,
  [COLLECTIONS.mapPoints]: 7 * DAY,
  [COLLECTIONS.mapRoutes]: 7 * DAY,
}

export const ttlFor = (collection: string): number => TTL_MS[collection] ?? CACHE_TTL_MS

export interface CacheEntry<T> {
  data: T
  updatedAt: number
}

/** Klucz cache z aplikacją i wersją schematu - zmiana wersji automatycznie czyści stare wpisy. */
export const cacheKey = (collection: string, scope = '', namespace: AppNamespace = 'web'): string =>
  `${cacheKeyPrefix(namespace)}:v${CACHE_SCHEMA_VERSION}:${collection}${scope ? `:${scope}` : ''}`

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Ostatni zapis do cache nie zmieścił się w magazynie (np. `QuotaExceededError`). */
let cacheStorageFailed = false

export const isCacheStorageFailed = (): boolean => cacheStorageFailed

/**
 * Odczyt wpisu. Domyślnie wygasły wpis to brak danych (ADR-0014 § 5.3);
 * `allowExpired` pozwala użyć go jako danych stale, gdy sieć zawiedzie (PR-07).
 */
export function readCache<T>(
  key: string,
  ttlMs: number = CACHE_TTL_MS,
  allowExpired = false,
): CacheEntry<T> | null {
  const raw = storage()?.getItem(key)
  if (!raw) return null
  try {
    const entry = JSON.parse(raw) as CacheEntry<T>
    if (typeof entry?.updatedAt !== 'number') return null
    if (!allowExpired && Date.now() - entry.updatedAt > ttlMs) return null
    return entry
  } catch {
    return null
  }
}

const isBrowserOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false

const evictOldestCacheEntry = (key: string, store: Storage): boolean => {
  const prefix = `${key.split(':v')[0] ?? CACHE_KEY_PREFIX}:`
  let oldestKey: string | null = null
  let oldestTs = Infinity
  for (const k of Object.keys(store)) {
    if (k === key || !k.startsWith(prefix)) continue
    let ts = 0
    try {
      const parsed = JSON.parse(store.getItem(k) ?? '') as Partial<CacheEntry<unknown>>
      if (typeof parsed?.updatedAt === 'number') ts = parsed.updatedAt
    } catch {
      ts = 0
    }
    if (ts < oldestTs) {
      oldestTs = ts
      oldestKey = k
    }
  }
  if (!oldestKey) return false
  try {
    store.removeItem(oldestKey)
    return true
  } catch {
    return false
  }
}

export function writeCache<T>(key: string, data: T): void {
  const store = storage()
  if (!store) return
  let serialized: string
  try {
    serialized = JSON.stringify({ data, updatedAt: Date.now() })
  } catch {
    return
  }
  while (true) {
    try {
      store.setItem(key, serialized)
      cacheStorageFailed = false
      return
    } catch (error) {
      if (isQuotaExceededError(error)) {
        if (!evictOldestCacheEntry(key, store)) {
          cacheStorageFailed = true
          return
        }
        continue
      }
      return
    }
  }
}

export interface ClearCacheOptions {
  scope?: string
  namespace?: AppNamespace
}

/**
 * Czyści cache jednej aplikacji. Bez argumentów kasuje wpisy pielgrzyma
 * (`ordynariat:web:cache:*`) i sprząta wspólne klucze sprzed A-05.
 * Panel przekazuje `{ namespace: 'admin' }` i nie dotyka cache pielgrzyma.
 */
export function clearCache({ scope, namespace = 'web' }: ClearCacheOptions = {}): void {
  const store = storage()
  if (!store) return
  const prefix = scope
    ? `${cacheKeyPrefix(namespace)}:v${CACHE_SCHEMA_VERSION}:${scope}`
    : `${cacheKeyPrefix(namespace)}:`
  for (const key of Object.keys(store)) {
    if (key.startsWith(prefix)) store.removeItem(key)
  }
  if (namespace === 'web') {
    for (const key of Object.keys(store)) {
      if (key.startsWith(`${CACHE_KEY_PREFIX}:`)) store.removeItem(key)
    }
  }
}

/**
 * Zwraca dane z cache natychmiast i odświeża je w tle.
 * Gdy cache jest pusty, czeka na pierwszą odpowiedź (fallback przy błędzie).
 */
export async function staleWhileRevalidate<T>(
  key: string,
  fetcher: () => Promise<T>,
  fallback: T,
): Promise<T> {
  const cached = readCache<T>(key)
  if (cached) {
    void fetcher()
      .then((fresh) => writeCache(key, fresh))
      .catch(() => undefined)
    return cached.data
  }
  try {
    const fresh = await fetcher()
    writeCache(key, fresh)
    return fresh
  } catch {
    return fallback
  }
}

/**
 * Wariant bez odświeżania w tle: w okresie TTL zwraca zapisane dane i NIE
 * wykonuje żądania sieciowego. Dla stron treści i pojedynczych pieśni,
 * żeby przeglądanie nie pobierało w kółko tych samych rekordów.
 * Gdy sieć zawiedzie, wygasły wpis wraca jako `stale` zamiast błędu (PR-07).
 */
const inFlightOnce = new Map<string, Promise<Result<unknown>>>()

export async function cachedResultOnce<T>(
  collection: string,
  scope: string,
  fetcher: () => Promise<Result<T>>,
  namespace: AppNamespace = 'web',
  options: CachedResultOptions = {},
): Promise<Result<T>> {
  const key = cacheKey(collection, scope, namespace)
  const ttl = TTL_MS[collection] ?? CACHE_TTL_MS
  if (isBrowserOffline()) {
    const offlineCached = readCache<T>(key, ttl, true)
    if (offlineCached) {
      return Date.now() - offlineCached.updatedAt > ttl
        ? { ok: true, data: offlineCached.data, stale: true }
        : ok(offlineCached.data)
    }
  }
  const cached = options.fresh ? null : readCache<T>(key, ttl)
  if (cached) return ok(cached.data)
  const flightKey = options.fresh ? `${key}:fresh` : key
  const existing = inFlightOnce.get(flightKey)
  if (existing) return existing as Promise<Result<T>>
  const pending = (async (): Promise<Result<T>> => {
    const result = await fetcher()
    if (result.ok) writeCache(key, result.data)
    else if (result.error.retryable) {
      const expired = readCache<T>(key, ttl, true)
      if (expired) return { ok: true, data: expired.data, stale: true }
    }
    return result
  })()
  inFlightOnce.set(flightKey, pending as Promise<Result<unknown>>)
  try {
    return await pending
  } finally {
    inFlightOnce.delete(flightKey)
  }
}

export interface CachedResultOptions {
  /** Pomija świeży cache i pobiera dane z sieci (odświeżenie po powrocie łącza). */
  fresh?: boolean
}

/**
 * Wariant dla repozytoriów zwracających `Result<T>`.
 * Błąd z API przy obecnym cache NIE kasuje danych - UI pokazuje dane i stan świeżości.
 * Po TTL wygasły wpis jest ostatnią linią obrony, oznaczoną jako `stale` (PR-07).
 *
 * UWAGA: wołają TYLKO dla treści publicznych. Dane osobowe nie mają tu drogi.
 */
export async function cachedResult<T>(
  collection: string,
  scope: string,
  fetcher: () => Promise<Result<T>>,
  namespace: AppNamespace = 'web',
  options: CachedResultOptions = {},
): Promise<Result<T>> {
  const key = cacheKey(collection, scope, namespace)
  const ttl = TTL_MS[collection] ?? CACHE_TTL_MS
  if (isBrowserOffline()) {
    const offlineCached = readCache<T>(key, ttl, true)
    if (offlineCached) {
      return Date.now() - offlineCached.updatedAt > ttl
        ? { ok: true, data: offlineCached.data, stale: true }
        : ok(offlineCached.data)
    }
  }
  const cached = options.fresh ? null : readCache<T>(key, ttl)
  if (cached) {
    void fetcher()
      .then((result) => {
        if (result.ok) writeCache(key, result.data)
      })
      .catch(() => undefined)
    return ok(cached.data)
  }
  const result = await fetcher()
  if (result.ok) writeCache(key, result.data)
  else if (result.error.retryable) {
    const expired = readCache<T>(key, ttl, true)
    if (expired) return { ok: true, data: expired.data, stale: true }
  }
  return result
}

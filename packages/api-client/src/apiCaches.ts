/**
 * Czyszczenie cache API z Cache Storage (issue #251).
 *
 * Moduł nie ma żadnych importów, żeby Service Worker mógł go wciągnąć
 * osobnym wejściem `@ordynariat/api-client/api-caches` bez klienta PocketBase.
 */

/** Prefiks cache API - wylogowanie usuwa wszystkie wersje, nie tylko bieżącą. */
export const API_CACHE_PREFIX = 'ordynariat-api-'

/**
 * Usuwa z Cache Storage wyłącznie cache API (`ordynariat-api-*`).
 * Precache aplikacji i fonty zostają, więc offline-first działa dalej po wylogowaniu.
 */
export async function clearApiCaches(): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    const names = await caches.keys()
    await Promise.all(
      names.filter((name) => name.startsWith(API_CACHE_PREFIX)).map((name) => caches.delete(name)),
    )
  } catch {
    /* Cache Storage może być zablokowane (np. tryb prywatny) */
  }
}

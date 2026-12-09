/**
 * Synchronizacja tła treści pielgrzymki dla trybu offline (ADR-0079).
 *
 * Odświeża plan, wydarzenia, punkty mapy, aktualności oraz pierwszą stronę
 * śpiewnika i modlitw przez `cachedResult` (`fresh: true`), więc odpowiedzi
 * trafiają do cache i są dostępne bez sieci. Dane osobowe (kontakty,
 * dokumenty) tu NIE są pobierane - zapisują się, gdy zalogowany użytkownik
 * otworzy ich ekran.
 */
import type { useSessionStore } from '@/stores/session'

type SessionRepos = Awaited<ReturnType<ReturnType<typeof useSessionStore>['loadRepos']>>

/** Najwyżej jedna pełna synchronizacja na godzinę - nie marnujemy transferu w terenie. */
export const OFFLINE_SYNC_INTERVAL_MS = 60 * 60 * 1000

/** Należna, gdy nie ma znacznika, znacznik jest uszkodzony albo starszy niż interwał. */
export const isOfflineSyncDue = (lastSyncAt: string | null, now: number): boolean => {
  if (!lastSyncAt) return true
  const last = Date.parse(lastSyncAt)
  if (Number.isNaN(last)) return true
  return now - last >= OFFLINE_SYNC_INTERVAL_MS
}

/**
 * Odświeża treść pielgrzymki w cache. Zwraca `true`, gdy choć jedno żądanie
 * `fresh` przyniosło świeże dane - wtedy wolno ustawić znacznik `lastSyncAt`.
 * Wynik `stale` (wygasły cache zwrócony zamiast błędu sieci) nie jest sukcesem.
 * Kategorie nie mają opcji `fresh`: trafienie w TTL to tylko cache, więc się nie liczą.
 */
export const syncPilgrimageContent = async (pilgrimageId: string, repos: SessionRepos): Promise<boolean> => {
  const [fresh] = await Promise.all([
    Promise.allSettled([
      repos.planDays.list(pilgrimageId, { fresh: true }),
      repos.events.list(pilgrimageId, { fresh: true }),
      repos.mapPoints.list(pilgrimageId, { fresh: true }),
      repos.news.list(pilgrimageId, { fresh: true }),
      ...(repos.songs?.page ? [repos.songs.page(pilgrimageId, { page: 1, perPage: 30, fresh: true })] : []),
      ...(repos.prayers?.page
        ? [repos.prayers.page(pilgrimageId, { page: 1, perPage: 30, fresh: true })]
        : []),
    ]),
    Promise.allSettled([
      ...(repos.songs?.categories ? [repos.songs.categories(pilgrimageId)] : []),
      ...(repos.prayers?.categories ? [repos.prayers.categories(pilgrimageId)] : []),
    ]),
  ])
  return fresh.some(
    (result) => result.status === 'fulfilled' && result.value.ok && result.value.stale !== true,
  )
}

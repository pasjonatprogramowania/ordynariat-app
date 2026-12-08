import { describe, expect, it, vi } from 'vitest'
import { isOfflineSyncDue, OFFLINE_SYNC_INTERVAL_MS, syncPilgrimageContent } from '../offlineSync'

type SyncRepos = Parameters<typeof syncPilgrimageContent>[1]

const ok = (data: unknown[] = []) => ({ ok: true as const, data })
const failed = () => ({
  ok: false as const,
  error: { kind: 'network', message: 'Brak sieci', retryable: true },
})

/** Atrapy repozytoriów - wynik każdej listy zależy od jej nazwy (`respond`), a wywołania są rejestrowane. */
const makeRepos = (respond: (name: string) => unknown = () => ok()) => {
  const list = (name: string) => vi.fn(async () => respond(name))
  const repos = {
    planDays: { list: list('planDays') },
    events: { list: list('events') },
    mapPoints: { list: list('mapPoints') },
    news: { list: list('news') },
    people: { list: list('people') },
    documents: { list: list('documents') },
    songs: { page: list('songs.page'), categories: list('songs.categories') },
    prayers: { page: list('prayers.page'), categories: list('prayers.categories') },
  }
  return repos as unknown as SyncRepos & typeof repos
}

describe('isOfflineSyncDue', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z')

  it('bez wcześniejszej synchronizacji jest należna', () => {
    expect(isOfflineSyncDue(null, now)).toBe(true)
  })

  it('świeża synchronizacja (30 min) nie jest należna ponownie', () => {
    expect(isOfflineSyncDue('2026-12-08T11:30:00.000Z', now)).toBe(false)
  })

  it('synchronizacja starsza niż godzina jest należna', () => {
    expect(OFFLINE_SYNC_INTERVAL_MS).toBe(60 * 60 * 1000)
    expect(isOfflineSyncDue('2026-12-08T10:30:00.000Z', now)).toBe(true)
  })

  it('uszkodzony znacznik czasu traktujemy jak brak - synchronizujemy od nowa', () => {
    expect(isOfflineSyncDue('nie-data', now)).toBe(true)
  })
})

describe('syncPilgrimageContent', () => {
  it('odświeża treść pielgrzymki z { fresh: true }', async () => {
    const repos = makeRepos()

    await syncPilgrimageContent('pil-1', repos)

    expect(repos.planDays.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.events.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.mapPoints.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.news.list).toHaveBeenCalledWith('pil-1', { fresh: true })
  })

  it('NEGATYWNY: nie pobiera danych osobowych w tle (kontakty, dokumenty)', async () => {
    const repos = makeRepos()

    await syncPilgrimageContent('pil-1', repos)

    expect(repos.people.list).not.toHaveBeenCalled()
    expect(repos.documents.list).not.toHaveBeenCalled()
  })

  it('zwraca true, gdy choć jedno żądanie się powiodło', async () => {
    const repos = makeRepos((name) => (name === 'news' ? ok() : failed()))

    await expect(syncPilgrimageContent('pil-1', repos)).resolves.toBe(true)
  })

  it('NEGATYWNY: zwraca false, gdy każde żądanie zawiodło', async () => {
    const repos = makeRepos(() => failed())

    await expect(syncPilgrimageContent('pil-1', repos)).resolves.toBe(false)
  })

  it('NEGATYWNY: wygasły cache (stale) przy braku sieci nie liczy się jako udane odświeżenie', async () => {
    const repos = makeRepos(() => ({ ok: true as const, data: [], stale: true }))

    await expect(syncPilgrimageContent('pil-1', repos)).resolves.toBe(false)
  })

  it('NEGATYWNY: trafienie w cache kategorii (bez fresh) nie liczy się, gdy świeże żądania zawiodły', async () => {
    const repos = makeRepos((name) => (name.endsWith('categories') ? ok(['Pieśń']) : failed()))

    await expect(syncPilgrimageContent('pil-1', repos)).resolves.toBe(false)
    expect(repos.songs.categories).toHaveBeenCalled()
  })
})

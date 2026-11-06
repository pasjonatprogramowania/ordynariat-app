import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { repos, sessionState } = vi.hoisted(() => ({
  repos: { pilgrimages: { list: vi.fn() } },
  sessionState: {
    isAuthenticated: true,
    userId: 'u1' as string | null,
    loadRepos: vi.fn(),
  },
}))

vi.mock('../session', () => ({
  useSessionStore: () => sessionState,
}))

import { usePilgrimageStore } from '../pilgrimage'

const pilgrimage = {
  id: 'p1',
  slug: 'pielgrzymka-a',
  name: 'Pielgrzymka A',
  startDate: '2026-07-01',
  endDate: '2026-07-10',
  status: 'published',
}

const cacheKey = 'ordynariat:web:cache:v2:pilgrimages:assigned:u1'

describe('pilgrimage store - start offline', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    repos.pilgrimages.list.mockReset()
    sessionState.loadRepos.mockReset()
    sessionState.loadRepos.mockResolvedValue(repos)
  })

  it('po TTL i błędzie sieci pokazuje zapisaną listę zamiast pustej', async () => {
    repos.pilgrimages.list.mockResolvedValueOnce({ ok: true, data: [pilgrimage] }).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = usePilgrimageStore()

    await store.load()
    expect(store.active?.id).toBe('p1')

    // Wpis starszy niż TTL - bez fallbacku byłby traktowany jak brak danych.
    localStorage.setItem(
      cacheKey,
      JSON.stringify({ data: [pilgrimage], updatedAt: Date.now() - 30 * 24 * 60 * 60 * 1000 }),
    )

    await store.load()

    expect(store.error).toBeNull()
    expect(store.active?.id).toBe('p1')
    expect(repos.pilgrimages.list).toHaveBeenCalledTimes(2)
  })
})

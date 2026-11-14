/**
 * Ulubione konta: wczytanie po zalogowaniu, zapis z `user` i konwergencja
 * po konflikcie unikalności (dane osobowe - bez cache, ADR-0005 pkt 2).
 */
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Favorite } from '@ordynariat/shared'
import { initAppData } from '@/app/appData'
import { useFavoritesStore } from '../favorites'

interface SessionState {
  token: string | null
  user: { id: string; role: 'user' | 'admin' } | null
}

interface PilgrimageState {
  activeId: string
}

const harness = vi.hoisted(() => ({
  favoritesRepo: { list: vi.fn(), add: vi.fn(), remove: vi.fn() },
  userPointsLoad: vi.fn(),
  userPointsClear: vi.fn(),
  queueClear: vi.fn(),
  session: null as unknown as SessionState,
  pilgrimage: null as unknown as PilgrimageState,
}))

vi.mock('@/app/queue', () => ({
  writeQueue: {
    flush: vi.fn(async () => undefined),
    resetBackoff: vi.fn(async () => undefined),
    clear: harness.queueClear,
  },
  markSessionReady: vi.fn(),
}))

vi.mock('@/stores/session', async () => {
  const { reactive } = await import('vue')
  const session = reactive({
    token: null as string | null,
    user: null as { id: string; role: 'user' | 'admin' } | null,
    get isAuthenticated(): boolean {
      return Boolean(this.token)
    },
    get userId(): string | null {
      return this.user?.id ?? null
    },
    restore: () => undefined,
    refreshUser: async () => ({ ok: true }),
    loadRepos: async () => ({ favorites: harness.favoritesRepo }),
  })
  harness.session = session
  return { useSessionStore: () => session }
})

vi.mock('@/stores/pilgrimage', async () => {
  const { reactive } = await import('vue')
  const pilgrimage = reactive({
    activeId: 'pil-1',
    get active(): { id: string } {
      return { id: this.activeId }
    },
    load: async () => undefined,
  })
  harness.pilgrimage = pilgrimage
  return { usePilgrimageStore: () => pilgrimage }
})

vi.mock('@/stores/library', () => ({
  useLibraryStore: () => ({ lastUpdatedAt: null, load: async () => undefined }),
}))

vi.mock('@/stores/userPoints', () => ({
  useUserPointsStore: () => ({ load: harness.userPointsLoad, clear: harness.userPointsClear }),
}))

const favorite = (overrides: Partial<Favorite> = {}): Favorite => ({
  id: 'fav-1',
  user: 'user-1',
  pilgrimage: 'pil-1',
  itemType: 'song',
  itemId: 'song-1',
  ...overrides,
})

let stopAppData: (() => void) | null = null

beforeEach(() => {
  vi.clearAllMocks()
  harness.session.token = null
  harness.session.user = null
  harness.pilgrimage.activeId = 'pil-1'
  harness.favoritesRepo.list.mockResolvedValue({ ok: true, data: [] })
  harness.favoritesRepo.add.mockResolvedValue({ ok: true, data: favorite() })
  harness.favoritesRepo.remove.mockResolvedValue({ ok: true, data: undefined })
  harness.userPointsLoad.mockResolvedValue(undefined)
  harness.queueClear.mockResolvedValue(undefined)
  setActivePinia(createPinia())
})

afterEach(() => {
  stopAppData?.()
  stopAppData = null
})

describe('favorites: konto użytkownika', () => {
  it('po zalogowaniu wczytuje ulubione i punkty, po wylogowaniu czyści listę', async () => {
    stopAppData = initAppData(() => undefined)
    const favorites = useFavoritesStore()
    await flushPromises()
    expect(harness.favoritesRepo.list).not.toHaveBeenCalled()

    harness.favoritesRepo.list.mockResolvedValue({ ok: true, data: [favorite()] })
    harness.session.token = 'token-1'
    harness.session.user = { id: 'user-1', role: 'user' }
    await flushPromises()

    expect(harness.favoritesRepo.list).toHaveBeenCalledWith('pil-1', {
      filter: 'pilgrimage = "pil-1" && user = "user-1"',
    })
    expect(harness.userPointsLoad).toHaveBeenCalledWith('pil-1')
    expect(favorites.items).toHaveLength(1)

    harness.session.token = null
    harness.session.user = null
    await flushPromises()

    expect(favorites.items).toHaveLength(0)
  })

  it('po zmianie pielgrzymki przeładowuje ulubione zalogowanego użytkownika', async () => {
    harness.session.token = 'token-1'
    harness.session.user = { id: 'user-1', role: 'user' }
    stopAppData = initAppData(() => undefined)
    await flushPromises()
    harness.favoritesRepo.list.mockClear()

    harness.pilgrimage.activeId = 'pil-2'
    await flushPromises()

    expect(harness.favoritesRepo.list).toHaveBeenCalledWith('pil-2', {
      filter: 'pilgrimage = "pil-2" && user = "user-1"',
    })
  })

  it('dodaje ulubione z identyfikatorem użytkownika i zapisuje w stanie', async () => {
    harness.session.token = 'token-1'
    harness.session.user = { id: 'user-1', role: 'user' }
    const favorites = useFavoritesStore()

    const added = await favorites.add('pil-1', 'song', 'song-1')

    expect(added).toBe(true)
    expect(harness.favoritesRepo.add).toHaveBeenCalledWith({
      user: 'user-1',
      pilgrimage: 'pil-1',
      itemType: 'song',
      itemId: 'song-1',
    })
    expect(favorites.isFavorite('song', 'song-1')).toBe(true)
  })

  it('po konflikcie unikalności przeładowuje listę z konta bez lokalnego duplikatu', async () => {
    harness.session.token = 'token-1'
    harness.session.user = { id: 'user-1', role: 'user' }
    harness.favoritesRepo.add.mockResolvedValue({
      ok: false,
      error: { kind: 'server', status: 400, message: 'Wartość musi być unikalna.', retryable: false },
    })
    harness.favoritesRepo.list.mockResolvedValue({ ok: true, data: [favorite()] })
    const favorites = useFavoritesStore()

    const added = await favorites.add('pil-1', 'song', 'song-1')

    expect(added).toBe(false)
    expect(harness.favoritesRepo.list).toHaveBeenCalledTimes(1)
    expect(favorites.items).toHaveLength(1)
    expect(favorites.error).toBe('Wartość musi być unikalna.')
  })
})

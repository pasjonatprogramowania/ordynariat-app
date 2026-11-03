import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paginated, Result, Song } from '@ordynariat/shared'

const { repos } = vi.hoisted(() => ({
  repos: {
    songs: { page: vi.fn(), pagePublic: vi.fn() },
    prayers: { page: vi.fn(), pagePublic: vi.fn() },
  },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ loadRepos: async () => repos }),
}))

import { useLibraryStore } from '../library'

const song = (id: string): Song => ({
  id,
  pilgrimage: 'pil-1',
  slug: id,
  title: id,
  lines: [],
  isPublished: true,
})

const page = (items: Song[], pageNumber: number, totalPages: number): Result<Paginated<Song>> => ({
  ok: true,
  data: { items, page: pageNumber, perPage: 30, totalItems: totalPages * 50, totalPages },
})

describe('useLibraryStore - stronicowane pieśni', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.songs.page.mockReset()
    repos.songs.pagePublic.mockReset()
  })

  it('dopisuje kolejne strony i kończy, gdy nie ma więcej', async () => {
    repos.songs.page
      .mockResolvedValueOnce(page([song('a'), song('b')], 1, 2))
      .mockResolvedValueOnce(page([song('c')], 2, 2))

    const store = useLibraryStore()

    await store.songs.load('pil-1')

    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', { page: 1, perPage: 30 })
    expect(store.songs.items.map((item) => item.id)).toEqual(['a', 'b'])
    expect(store.songs.hasMore).toBe(true)

    await store.songs.load('pil-1')

    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', { page: 2, perPage: 30 })
    expect(store.songs.items.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(store.songs.hasMore).toBe(false)
  })

  it('search resetuje listę i pyta serwer o stronę pierwszą z frazą', async () => {
    repos.songs.page
      .mockResolvedValueOnce(page([song('a'), song('b')], 1, 2))
      .mockResolvedValueOnce(page([song('b')], 1, 1))

    const store = useLibraryStore()

    await store.songs.load('pil-1')
    await store.songs.search('barka')

    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', {
      page: 1,
      perPage: 30,
      search: 'barka',
    })
    expect(store.songs.items.map((item) => item.id)).toEqual(['b'])
    expect(store.songs.query).toBe('barka')
    expect(store.songs.hasMore).toBe(false)
  })

  it('setSort ustawia porządek i wczytuje stronę pierwszą z sortem', async () => {
    repos.songs.page
      .mockResolvedValueOnce(page([song('a')], 1, 2))
      .mockResolvedValueOnce(page([song('b')], 1, 1))

    const store = useLibraryStore()

    await store.songs.load('pil-1')
    expect(store.songs.sort).toBe('')
    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', { page: 1, perPage: 30 })

    await store.songs.setSort('title')

    expect(store.songs.sort).toBe('title')
    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', {
      page: 1,
      perPage: 30,
      sort: 'title',
    })
    expect(store.songs.items.map((item) => item.id)).toEqual(['b'])
  })

  it('setCategory filtruje po kategorii i wczytuje stronę pierwszą', async () => {
    repos.songs.page
      .mockResolvedValueOnce(page([song('a')], 1, 2))
      .mockResolvedValueOnce(page([song('b')], 1, 1))

    const store = useLibraryStore()

    await store.songs.load('pil-1')
    await store.songs.setCategory('Maryjne')

    expect(store.songs.category).toBe('Maryjne')
    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', {
      page: 1,
      perPage: 30,
      category: 'Maryjne',
    })
    expect(store.songs.items.map((item) => item.id)).toEqual(['b'])
  })

  it('tryb publiczny laduje przez pagePublic i wyszukuje ponownie przez pagePublic', async () => {
    repos.songs.pagePublic
      .mockResolvedValueOnce(page([song('a'), song('b')], 1, 1))
      .mockResolvedValueOnce(page([song('b')], 1, 1))

    const store = useLibraryStore()

    await store.songs.load('')

    expect(repos.songs.pagePublic).toHaveBeenLastCalledWith({ page: 1, perPage: 200 })
    expect(store.songs.items.map((item) => item.id)).toEqual(['a', 'b'])

    await store.songs.search('x')

    expect(repos.songs.pagePublic).toHaveBeenLastCalledWith({ page: 1, perPage: 200, search: 'x' })
    expect(store.songs.items.map((item) => item.id)).toEqual(['b'])
  })

  it('tryb publiczny usuwa duplikaty tego samego slugu między stronami', async () => {
    repos.songs.pagePublic
      .mockResolvedValueOnce(page([song('a'), song('b')], 1, 2))
      .mockResolvedValueOnce(page([song('b'), song('c')], 2, 2))

    const store = useLibraryStore()

    await store.songs.load('')
    await store.songs.load('')

    expect(store.songs.items.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(store.songs.hasMore).toBe(false)
  })

  it('błąd ustawia komunikat i nie gubi wczytanych pozycji', async () => {
    repos.songs.page.mockResolvedValueOnce(page([song('a')], 1, 2)).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })

    const store = useLibraryStore()

    await store.songs.load('pil-1')
    await store.songs.load('pil-1')

    expect(store.songs.error).toBe('Brak sieci')
    expect(store.songs.items.map((item) => item.id)).toEqual(['a'])
    expect(store.songs.hasMore).toBe(true)
  })
})

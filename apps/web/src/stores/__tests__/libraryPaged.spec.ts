import { createPinia, setActivePinia } from 'pinia'
import { watch } from 'vue'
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

  describe('kandydaci do rankingu (issue #361)', () => {
    /** Zbiór pieśni: każda pasuje do frazy `pieśń`; `Różaniec` jest na końcu (ostatnia strona). */
    const dataset = (count: number): Song[] => [
      ...Array.from({ length: count }, (_, index) => ({
        ...song(`piesn-${index}`),
        title: `Pieśń ${index}`,
      })),
      { ...song('rozaniec'), title: 'Różaniec pieśń' },
    ]

    /** Fałszywy serwer: filtruje po tytule i dzieli na strony po 30, jak API. */
    const serve = (all: Song[]) =>
      repos.songs.page.mockImplementation(
        async (_pilgrimageId: string, options: { page: number; perPage: number; search?: string }) => {
          await new Promise((resolve) => setTimeout(resolve, 10))
          const needle = (options.search ?? '').toLowerCase()
          const matches = all.filter((item) => item.title.toLowerCase().includes(needle))
          const totalPages = Math.max(1, Math.ceil(matches.length / options.perPage))
          const items = matches.slice((options.page - 1) * options.perPage, options.page * options.perPage)
          return {
            ok: true,
            data: {
              items,
              page: options.page,
              perPage: options.perPage,
              totalItems: matches.length,
              totalPages,
            },
          }
        },
      )

    it('ponowne wejście do listy z aktywną frazą wczytuje wszystkich kandydatów, nie tylko stronę pierwszą', async () => {
      serve(dataset(89))
      const store = useLibraryStore()

      await store.songs.load('pil-1', { reset: true })
      await store.songs.search('pieśń')
      await store.songs.load('pil-1', { reset: true })

      expect(store.songs.items.map((item) => item.id)).toContain('rozaniec')
      expect(store.songs.items).toHaveLength(90)
    })

    it('ogranicza wczytywanie do 20 stron kandydatów', async () => {
      serve(dataset(700))
      const store = useLibraryStore()

      await store.songs.load('pil-1', { reset: true })
      await store.songs.search('pieśń')

      expect(store.songs.items).toHaveLength(600)
    })

    it('itemsQuery opisuje frazę, dla której wczytano pozycje, a nie wpisaną właśnie', async () => {
      serve(dataset(5))
      const store = useLibraryStore()

      await store.songs.load('pil-1', { reset: true })
      await store.songs.search('pieśń')
      store.songs.query = 'rozaniec'

      expect(store.songs.itemsQuery).toBe('pieśń')
    })

    it('po nieudanym wyszukiwaniu dopisywanie nie miesza starej listy z nową frazą', async () => {
      serve(dataset(89))
      const store = useLibraryStore()

      await store.songs.load('pil-1', { reset: true })
      repos.songs.page.mockResolvedValueOnce({
        ok: false,
        error: { kind: 'network', message: 'Brak sieci', retryable: true },
      })
      await store.songs.search('różaniec')
      await store.songs.load('pil-1')

      expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', {
        page: 1,
        perPage: 30,
        search: 'różaniec',
      })
      expect(store.songs.items.map((item) => item.id)).toEqual(['rozaniec'])
      expect(store.songs.itemsQuery).toBe('różaniec')
    })

    it('ponowienie po nieudanej zmianie porządku dociąga wszystkich kandydatów', async () => {
      serve(dataset(89))
      const store = useLibraryStore()

      await store.songs.load('pil-1', { reset: true })
      await store.songs.search('pieśń')
      repos.songs.page.mockResolvedValueOnce({
        ok: false,
        error: { kind: 'network', message: 'Brak sieci', retryable: true },
      })
      await store.songs.setSort('title')
      expect(store.songs.items).toHaveLength(0)

      await store.songs.load('pil-1')

      expect(store.songs.items).toHaveLength(90)
    })

    it('zmiana porządku w trakcie dociągania kandydatów nie przekracza limitu stron', async () => {
      serve(dataset(700))
      const store = useLibraryStore()

      await store.songs.load('pil-1', { reset: true })
      const searching = store.songs.search('pieśń')
      await vi.waitFor(() => expect(repos.songs.page.mock.calls.length).toBeGreaterThanOrEqual(3))
      await store.songs.setSort('title')
      await searching

      const pages = repos.songs.page.mock.calls.map((call) => (call[1] as { page: number }).page)
      expect(Math.max(...pages)).toBeLessThanOrEqual(20)
      expect(store.songs.items).toHaveLength(600)
    })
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

  it('wyjątek z repozytorium kończy wczytywanie i pokazuje błąd', async () => {
    repos.songs.page.mockRejectedValueOnce(new Error('Brak połączenia'))

    const store = useLibraryStore()

    await store.songs.load('pil-1', { reset: true })

    expect(store.songs.loading).toBe(false)
    expect(store.songs.error).toBe('Nie udało się wczytać listy. Spróbuj ponownie.')
  })

  it('search(null) po kliknięciu "Wyczyść" traktuje frazę jako pustą', async () => {
    repos.songs.page.mockResolvedValue(page([song('a')], 1, 1))
    const store = useLibraryStore()
    await store.songs.load('pil-1')

    await store.songs.search(null)

    expect(store.songs.query).toBe('')
    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', { page: 1, perPage: 30 })
  })

  it('loading nie gaśnie między stronami dociągania kandydatów', async () => {
    const store = useLibraryStore()
    repos.songs.page.mockImplementation(async (_id: string, options: { page: number }) =>
      page([song(`s${options.page}`)], options.page, 3),
    )
    await store.songs.load('pil-1')

    const seen: boolean[] = []
    const stop = watch(
      () => store.songs.loading,
      (value) => seen.push(value),
      { flush: 'sync' },
    )
    await store.songs.search('pan')
    stop()

    expect(store.songs.items.map((item) => item.id)).toEqual(['s1', 's2', 's3'])
    expect(seen).toEqual([true, false])
  })

  it('ponowienie po błędzie dalszej strony wznawia dociąganie kandydatów', async () => {
    repos.songs.page
      .mockResolvedValueOnce(page([song('a')], 1, 3))
      .mockResolvedValueOnce({ ok: false, error: { kind: 'network', message: 'Błąd', retryable: true } })
      .mockResolvedValueOnce(page([song('b')], 2, 3))
      .mockResolvedValueOnce(page([song('c')], 3, 3))
    const store = useLibraryStore()
    store.songs.query = 'pan'

    await store.songs.load('pil-1')
    expect(store.songs.error).toBe('Błąd')
    expect(store.songs.loading).toBe(false)

    await store.songs.load('pil-1')

    expect(store.songs.items.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(store.songs.hasMore).toBe(false)
  })
})

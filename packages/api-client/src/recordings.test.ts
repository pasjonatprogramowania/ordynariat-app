// Repozytorium nagrań (ADR-0065): filtry widoczności, adres audio bez tokenu, ponawianie konwersji.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import { RecordingsRepository } from './repositories.js'
import { installFetch, jsonResponse } from './testing.js'

const BASE = 'http://pb.test'

const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })

const listBody = (items: unknown[]) =>
  jsonResponse({ page: 1, perPage: 200, totalItems: items.length, totalPages: 1, items })

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RecordingsRepository (ADR-0065)', () => {
  it('kategorie: wspólne i przypisane do pielgrzymki, posortowane', async () => {
    const { calls } = installFetch(() => listBody([]))

    await new RecordingsRepository(client()).listCategories('p1')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/collections/recording_categories/records')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "" || pilgrimage = "p1"')
    expect(url.searchParams.get('sort')).toBe('sort_order,name')
  })

  it('nagrania: filtr po kategorii z escapowaniem wartości', async () => {
    const { calls } = installFetch(() => listBody([]))

    await new RecordingsRepository(client()).listRecordings('a"b')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/collections/recordings/records')
    expect(url.searchParams.get('filter')).toBe('category = "a\\"b"')
  })

  it('mapuje nagranie z bazy na model domenowy', async () => {
    installFetch(() =>
      listBody([
        {
          id: 'n1',
          category: 'c1',
          title: 'Stacja I',
          audio: 'stacja-1.m4a',
          duration_s: 312,
          size_bytes: 2_500_000,
          status: 'ready',
        },
      ]),
    )

    const result = await new RecordingsRepository(client()).listRecordings('c1')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data[0]).toMatchObject({ id: 'n1', title: 'Stacja I', status: 'ready', durationS: 312 })
  })

  it('adres audio nie zawiera tokenu sesji (URL jest kluczem cache offline)', () => {
    const pb = client()
    pb.setToken('sekretny-token-sesji')

    const url = new RecordingsRepository(pb).audioUrl({
      id: 'n1',
      category: 'c1',
      title: 'Stacja I',
      audio: 'stacja-1.m4a',
      status: 'ready',
    })

    expect(url).toBe(`${BASE}/api/files/recordings/n1/stacja-1.m4a`)
  })

  it('brak pliku audio daje brak adresu', () => {
    const url = new RecordingsRepository(client()).audioUrl({
      id: 'n1',
      category: 'c1',
      title: 'Stacja I',
      status: 'pending',
    })
    expect(url).toBeUndefined()
  })

  it('nowe nagranie startuje w kolejce konwersji (status pending)', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'n1', category: 'c1', title: 'Stacja I', status: 'pending' }),
    )

    const result = await new RecordingsRepository(client()).createRecording({
      category: 'c1',
      title: 'Stacja I',
    })

    expect(result.ok).toBe(true)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.body).toMatchObject({ category: 'c1', title: 'Stacja I', status: 'pending' })
  })

  it('ponowienie konwersji ustawia status pending i czyści błąd', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'n1', category: 'c1', title: 'Stacja I', status: 'pending', error: '' }),
    )

    const result = await new RecordingsRepository(client()).retry('n1')

    expect(result.ok).toBe(true)
    expect(calls[0]?.method).toBe('PATCH')
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/collections/recordings/records/n1')
    expect(calls[0]?.body).toEqual({ status: 'pending', error: '' })
  })

  it('oryginał wysyła osobnym zapisem multipart do recording_sources', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: 's1', recording: 'n1' }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await new RecordingsRepository(client()).uploadSource(
      'n1',
      new Blob(['x'], { type: 'audio/wav' }),
    )

    expect(result.ok).toBe(true)
    const [input, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(String(input)).toContain('/api/collections/recording_sources/records')
    expect(init.method).toBe('POST')
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('recording')).toBe('n1')
  })
})

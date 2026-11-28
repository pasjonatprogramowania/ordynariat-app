/**
 * Załączniki plikowe (ADR-0038): wysyłka multipart i budowa URL pliku.
 * Bez sieci - `fetch` jest podmieniony na atrapę.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildFileUrl, createPocketBaseClient } from './client.js'
import { request } from './http.js'
import { NewsRepository, PilgrimageDocumentsRepository, recordFormData } from './repositories.js'

const BASE = 'http://pb.test'

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('buildFileUrl', () => {
  it('buduje adres pliku PocketBase i ucina końcowy ukośnik bazy', () => {
    expect(buildFileUrl('http://pb.test/', 'news', 'n1', 'plakat.jpg')).toBe(
      'http://pb.test/api/files/news/n1/plakat.jpg',
    )
  })

  it('dodaje token do URL pliku chronionego', () => {
    expect(buildFileUrl('http://pb.test', 'chat_messages', 'm1', 'plik.pdf', 'tok en')).toBe(
      'http://pb.test/api/files/chat_messages/m1/plik.pdf?token=tok%20en',
    )
  })

  it('metoda klienta używa skonfigurowanego adresu', () => {
    const client = createPocketBaseClient({ baseUrl: BASE, retries: 0 })
    expect(client.fileUrl('pilgrimage_documents', 'd1', 'regulamin.pdf')).toBe(
      'http://pb.test/api/files/pilgrimage_documents/d1/regulamin.pdf',
    )
  })
})

describe('recordFormData', () => {
  it('skalary zamienia na stringi, tablice na JSON, pliki dokleja', () => {
    const image = new Blob(['img'], { type: 'image/jpeg' })
    const form = recordFormData(
      { pilgrimage: 'p1', title: 'X', sort_order: 2, is_published: true, groups: ['g1'] },
      { image },
    )

    expect(form.get('pilgrimage')).toBe('p1')
    expect(form.get('sort_order')).toBe('2')
    expect(form.get('is_published')).toBe('true')
    expect(form.get('groups')).toBe('["g1"]')
    // FormData opakowuje Blob w File - liczy się typ i obecność.
    expect(form.get('image')).toBeInstanceOf(Blob)
    expect((form.get('image') as Blob).type).toBe('image/jpeg')
    expect(form.get('file')).toBeNull()
  })

  it('bez plików wysyła sam rekord', () => {
    const form = recordFormData({ title: 'X' })

    expect(form.get('title')).toBe('X')
    expect(form.get('file')).toBeNull()
    expect(form.get('image')).toBeNull()
  })
})

describe('wysyłka multipart przez http', () => {
  it('nie ustawia JSON-owego Content-Type i nie stringifikuje FormData', async () => {
    const seen: { headers: Record<string, string>; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        seen.push({ headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body })
        return jsonResponse({ ok: true })
      }),
    )
    const form = new FormData()
    form.append('title', 'X')

    const result = await request<{ ok: boolean }>(BASE, '/api/collections/news/records', {
      method: 'POST',
      body: form,
    })

    expect(result).toEqual({ ok: true })
    expect(seen[0]?.body).toBe(form)
    expect(seen[0]?.headers['Content-Type']).toBeUndefined()
  })

  it('JSON-owe wywołania nadal wysyłają Content-Type application/json', async () => {
    const seen: { headers: Record<string, string>; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        seen.push({ headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body })
        return jsonResponse({ ok: true })
      }),
    )

    await request(BASE, '/api/collections/news/records', { method: 'POST', body: { title: 'X' } })

    expect(seen[0]?.headers['Content-Type']).toBe('application/json')
    expect(seen[0]?.body).toBe('{"title":"X"}')
  })
})

describe('repozytoria z plikami', () => {
  const newsRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'n1',
    pilgrimage: 'p1',
    title: 'Zbiórka',
    body: 'Zbiórka o 8:00',
    ...overrides,
  })

  it('createWithFiles wysyła FormData i mapuje plik/zdjęcie z odpowiedzi', async () => {
    const seen: { body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        seen.push({ body: init?.body })
        return jsonResponse(newsRecord({ image: 'plakat.jpg', file: 'regulamin.pdf' }))
      }),
    )

    const result = await new NewsRepository(
      createPocketBaseClient({ baseUrl: BASE, retries: 0 }),
    ).createWithFiles(
      { pilgrimage: 'p1', title: 'Zbiórka', body: 'Zbiórka o 8:00' },
      { image: new Blob(['i'], { type: 'image/jpeg' }) },
    )

    expect(result.ok).toBe(true)
    expect(seen[0]?.body).toBeInstanceOf(FormData)
    const form = seen[0]?.body as FormData
    expect(form.get('title')).toBe('Zbiórka')
    expect(form.get('image')).toBeInstanceOf(Blob)
    if (!result.ok) return
    expect(result.data.image).toBe('plakat.jpg')
    expect(result.data.file).toBe('regulamin.pdf')
  })

  it('createWithFile dokumentu wysyła FormData z polem file', async () => {
    const seen: { body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        seen.push({ body: init?.body })
        return jsonResponse({
          id: 'd1',
          pilgrimage: 'p1',
          name: 'Regulamin',
          file: 'regulamin.pdf',
          is_published: true,
        })
      }),
    )

    const result = await new PilgrimageDocumentsRepository(
      createPocketBaseClient({ baseUrl: BASE, retries: 0 }),
    ).createWithFile(
      { pilgrimage: 'p1', name: 'Regulamin', isPublished: true },
      new Blob(['pdf'], { type: 'application/pdf' }),
    )

    expect(result.ok).toBe(true)
    expect(seen[0]?.body).toBeInstanceOf(FormData)
    if (!result.ok) return
    expect(result.data.file).toBe('regulamin.pdf')
  })

  it('błąd serwera przy uploadzie zwraca Result, nie rzuca', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ code: 400, message: 'x', data: {} }, 400)),
    )

    const result = await new NewsRepository(
      createPocketBaseClient({ baseUrl: BASE, retries: 0 }),
    ).createWithFiles(
      { pilgrimage: 'p1', title: 'Zbiórka', body: 'Zbiórka o 8:00' },
      { file: new Blob(['x'], { type: 'application/pdf' }) },
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('validation')
  })
})

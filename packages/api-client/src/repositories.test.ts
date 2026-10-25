import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import {
  AccessLogsRepository,
  EventsRepository,
  FavoritesRepository,
  ParticipantsRepository,
  PilgrimagesRepository,
  PlanDaysRepository,
  PrayersRepository,
  SongsRepository,
  UserPointsRepository,
  createRepositories,
} from './repositories.js'
import { installFetch, jsonResponse, pbError } from './testing.js'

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

describe('repozytoria treści', () => {
  it('filtruje po pielgrzymce i ustawia paginację per kolekcja', async () => {
    const { calls } = installFetch(() => listBody([]))

    await new SongsRepository(client()).list('p1')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "p1"')
    expect(url.searchParams.get('perPage')).toBe('200')
  })

  it('mapuje rekordy z bazy na model domenowy', async () => {
    installFetch(() =>
      listBody([
        {
          id: 's1',
          pilgrimage: 'p1',
          slug: 'barka',
          title: 'Barka',
          lines: [{ text: 'Witaj', chords: 'C' }],
          is_published: true,
        },
      ]),
    )

    const result = await new SongsRepository(client()).list('p1')

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data[0]?.title).toBe('Barka')
      expect(result.data[0]?.isPublished).toBe(true)
      expect(result.data[0]?.lines).toEqual([{ text: 'Witaj', chords: 'C' }])
    }
  })

  it('nie po cichu gubi rekordów niezgodnych z kontraktem', async () => {
    installFetch(() => listBody([{ id: 'zla', pilgrimage: 'p1', slug: 'x' }]))

    const result = await new SongsRepository(client()).list('p1')

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('validation')
      expect(result.error.details?.[0]?.path).toBe('zla')
    }
  })

  it('plan dnia i wydarzenia mają własną paginację', async () => {
    const { calls } = installFetch(() => listBody([]))
    const api = client()

    await new PlanDaysRepository(api).list('p1')
    await new EventsRepository(api).list('p1')
    await new PrayersRepository(api).list('p1')

    expect(new URL(calls[0]?.url ?? '').searchParams.get('perPage')).toBe('100')
    expect(new URL(calls[1]?.url ?? '').searchParams.get('perPage')).toBe('300')
    expect(new URL(calls[2]?.url ?? '').searchParams.get('perPage')).toBe('200')
  })

  it('cacheuje wyłącznie treści publiczne', async () => {
    installFetch(() => listBody([]))
    const api = client()

    await new SongsRepository(api).list('p1')
    await new EventsRepository(api).list('p1')
    await new PilgrimagesRepository(api).published()

    expect(Object.keys(localStorage)).toContain('ordynariat:cache:v1:songs:p1')
    expect(Object.keys(localStorage)).toContain('ordynariat:cache:v1:events:p1')
  })

  it('nie cacheuje szkiców pielgrzymek (lista organizatora)', async () => {
    installFetch(() => listBody([]))

    await new PilgrimagesRepository(client()).list()

    expect(Object.keys(localStorage)).toHaveLength(0)
  })
})

describe('repozytoria danych osobowych', () => {
  it('nie zapisują nic w cache', async () => {
    installFetch(() => listBody([]))
    const api = client()

    await new ParticipantsRepository(api).list('p1')
    await new FavoritesRepository(api).list('p1')
    await new UserPointsRepository(api).list('p1')
    await new AccessLogsRepository(api).list('p1')

    expect(Object.keys(localStorage)).toHaveLength(0)
  })

  it('lista uczestników ma własną paginację i filtr pielgrzymki', async () => {
    const { calls } = installFetch(() => listBody([]))

    await new ParticipantsRepository(client()).list('p1')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "p1"')
    expect(url.searchParams.get('perPage')).toBe('50')
  })

  it('zapis uczestnika wysyła nazwy pól z bazy', async () => {
    const { calls } = installFetch(() => jsonResponse({ id: 'u1', pilgrimage: 'p1' }))

    await new ParticipantsRepository(client()).create({
      pilgrimageId: 'p1',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      consentProcessing: true,
      consentHealth: false,
      consentImage: false,
    })

    const body = calls[0]?.body as Record<string, unknown>
    expect(body.first_name).toBe('Jan')
    expect(body.pilgrimage).toBe('p1')
    expect(body.consent_processing).toBe(true)
  })

  it('odrzuca zapis, gdy serwer zwraca rekord bez wymaganych pól', async () => {
    installFetch(() => jsonResponse({ id: 'u1' }))

    const result = await new ParticipantsRepository(client()).create({
      pilgrimageId: 'p1',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      consentProcessing: true,
      consentHealth: false,
      consentImage: false,
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('validation')
    }
  })
})

describe('paginacja serwerowa (panel organizatora)', () => {
  it('zwraca metadane strony', async () => {
    installFetch(() =>
      jsonResponse({
        page: 2,
        perPage: 50,
        totalItems: 120,
        totalPages: 3,
        items: [
          {
            id: 'u1',
            pilgrimage: 'p1',
            first_name: 'Jan',
            last_name: 'Kowalski',
            email: 'jan@example.com',
            phone: '123456789',
            status: 'confirmed',
          },
        ],
      }),
    )

    const result = await new ParticipantsRepository(client()).listPage('p1', { page: 2 })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.page).toBe(2)
      expect(result.data.totalItems).toBe(120)
      expect(result.data.totalPages).toBe(3)
      expect(result.data.items[0]?.firstName).toBe('Jan')
    }
  })
})

describe('obsługa błędów', () => {
  it('zwraca Result zamiast wyjątku', async () => {
    installFetch(() => pbError(403))

    const result = await new SongsRepository(client()).list('p1')

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('forbidden')
      expect(result.error.status).toBe(403)
      expect(result.error.retryable).toBe(false)
      expect(result.error.message).toBe('Brak uprawnień do tej operacji.')
    }
  })

  it('nie cacheuje błędu', async () => {
    installFetch(() => pbError(500))

    await new SongsRepository(client()).list('p1')

    expect(Object.keys(localStorage)).toHaveLength(0)
  })
})

describe('komplet repozytoriów', () => {
  it('createRepositories daje repozytorium na każdą kolekcję', () => {
    const repositories = createRepositories(client())

    expect(repositories.songs).toBeInstanceOf(SongsRepository)
    expect(repositories.participants).toBeInstanceOf(ParticipantsRepository)
    expect(repositories.auth).toBeDefined()
  })
})

const participantRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  pilgrimage: 'p1',
  first_name: 'Jan',
  last_name: 'Kowalski',
  email: 'jan@example.com',
  phone: '123456789',
  status: 'pending',
  updated: '2026-01-01 10:00:00.000Z',
  ...overrides,
})

describe('tabela i edycja uczestnika (E3-04/E3-05)', () => {
  it('wysyła paginację, sortowanie i filtr jako parametry serwera', async () => {
    const { calls } = installFetch(() => listBody([]))

    await new ParticipantsRepository(client()).listPage('p1', {
      page: 2,
      perPage: 50,
      sort: '-lastName',
      filter: 'pilgrimage = "p1" && status = "confirmed"',
    })

    const params = new URL(calls[0]?.url ?? '').searchParams
    expect(params.get('page')).toBe('2')
    expect(params.get('perPage')).toBe('50')
    expect(params.get('sort')).toBe('-lastName')
    expect(params.get('filter')).toBe('pilgrimage = "p1" && status = "confirmed"')
  })

  it('updateAdmin wysyła PATCH wyłącznie ze zmienionym polem', async () => {
    const { calls } = installFetch(() => jsonResponse(participantRecord({ status: 'confirmed' })))

    const result = await new ParticipantsRepository(client()).updateAdmin('u1', { status: 'confirmed' })

    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.body).toEqual({ status: 'confirmed' })
  })

  it('konflikt wersji kończy się błędem 409 bez wysłania PATCH-a', async () => {
    const { calls } = installFetch(() =>
      jsonResponse(participantRecord({ updated: '2026-02-02 10:00:00.000Z' })),
    )

    const result = await new ParticipantsRepository(client()).updateAdmin(
      'u1',
      { status: 'confirmed' },
      '2026-01-01 10:00:00.000Z',
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.status).toBe(409)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('GET')
  })

  it('błąd 422 wskazuje konkretne pole formularza', async () => {
    installFetch(() =>
      pbError(422, { phone: { code: 'validation_invalid_format', message: 'Nieprawidłowy telefon' } }),
    )

    const result = await new ParticipantsRepository(client()).updateAdmin('u1', { phone: '123' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('validation')
    expect(result.error.details?.[0]?.path).toBe('phone')
  })
})

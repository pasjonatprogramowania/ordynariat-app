import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cacheKey } from './cache.js'
import { createPocketBaseClient } from './client.js'
import { COLLECTIONS } from '@ordynariat/shared'
import {
  AccessLogsRepository,
  DriveLinksRepository,
  EventsRepository,
  FavoritesRepository,
  FeedbackRepository,
  GroupsRepository,
  MapRoutesRepository,
  NewsRepository,
  ParticipantsRepository,
  PeopleRepository,
  PilgrimagesRepository,
  PlanDaysRepository,
  PrayersRepository,
  SongsRepository,
  UserPointsRepository,
  UsersRepository,
  createRepositories,
} from './repositories.js'
import { emptyResponse, installFetch, jsonResponse, pbError } from './testing.js'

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

  it('findFresh omija cache service workera, a brak dostępu to pusty wynik, nie błąd', async () => {
    const { calls } = installFetch(() => listBody([]))

    const result = await new PilgrimagesRepository(client()).findFresh('p"1')

    expect(result).toEqual({ ok: true, data: null })
    expect(calls[0]?.cache).toBe('no-store')
    const url = new URL(calls[0]?.url ?? '')
    // Lista zamiast odczytu po id: PocketBase odpowiada 404 na rekord ukryty regułą dostępu.
    expect(url.pathname).toMatch(/\/pilgrimages\/records$/)
    expect(url.searchParams.get('filter')).toBe('id = "p\\"1"')
  })

  it('findFresh zwraca pielgrzymkę z flagą czatu', async () => {
    installFetch(() =>
      listBody([
        {
          id: 'p1',
          name: 'Pielgrzymka',
          slug: 'pielgrzymka',
          edition: 2026,
          start_date: '2026-08-15',
          end_date: '2026-08-20',
          status: 'published',
          enrollment_open: true,
          collect_pesel: false,
          retention_months: 12,
          chat_disabled: true,
        },
      ]),
    )

    const result = await new PilgrimagesRepository(client()).findFresh('p1')

    expect(result.ok && result.data?.chatDisabled).toBe(true)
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

    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:songs:p1')
    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:events:p1')
  })

  it('nie cacheuje szkiców pielgrzymek (lista organizatora)', async () => {
    installFetch(() => listBody([]))

    await new PilgrimagesRepository(client()).list()

    expect(Object.keys(localStorage)).toHaveLength(0)
  })

  it('publiczna lista do zapisu nie wymaga tokenu i mapuje tylko bezpieczne pola', async () => {
    const { calls } = installFetch((call) =>
      call.url.includes('/api/ordynariat/pilgrimages/public')
        ? jsonResponse({
            items: [
              {
                id: 'p1',
                name: 'Pielgrzymka 2026',
                slug: 'pielgrzymka-2026',
                start_date: '2026-08-15',
                end_date: '2026-08-20',
                enrollment_open: true,
                enrollment_opens_at: '',
                enrollment_closes_at: '',
                privacy_policy_url: 'https://example.org/rodo',
              },
            ],
          })
        : listBody([]),
    )

    const result = await new PilgrimagesRepository(client()).publicSignupOptions()

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data[0]?.id).toBe('p1')
    expect(result.data[0]?.enrollmentOpen).toBe(true)
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/ordynariat/pilgrimages/public')
    expect(calls[0]?.headers.Authorization).toBeUndefined()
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
      userId: 'u1',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      militaryUnit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      consentProcessing: true,
      consentHealth: false,
      consentImage: true,
    })

    const body = calls[0]?.body as Record<string, unknown>
    expect(body.first_name).toBe('Jan')
    expect(body.pilgrimage).toBe('p1')
    expect(body.user).toBe('u1')
    expect(body.military_unit).toBe('1 Brygada Pancerna')
    expect(body.rank).toBe('kapral')
    expect(body.position).toBe('dowódca drużyny')
    expect(body.consent_processing).toBe(true)
    expect(body.consent_image).toBe(true)
  })

  it('odrzuca zapis, gdy serwer zwraca rekord bez wymaganych pól', async () => {
    installFetch(() => jsonResponse({ id: 'u1' }))

    const result = await new ParticipantsRepository(client()).create({
      pilgrimageId: 'p1',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      militaryUnit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      consentProcessing: true,
      consentHealth: false,
      consentImage: true,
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

const songRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 's1',
  pilgrimage: 'p1',
  slug: 'barka',
  title: 'Barka',
  lines: [{ text: 'Witaj', chords: 'C' }],
  is_published: true,
  ...overrides,
})

const prayerRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 'm1',
  pilgrimage: 'p1',
  slug: 'ojcze-nasz',
  title: 'Ojcze nasz',
  body: 'Ojcze nasz, któryś jest w niebie',
  ...overrides,
})

const pageBody = (items: unknown[], page = 1, perPage = 30, totalItems = items.length) =>
  jsonResponse({
    page,
    perPage,
    totalItems,
    totalPages: Math.max(1, Math.ceil(totalItems / perPage)),
    items,
  })

describe('strony treści z wyszukiwaniem i pobraniem po slugu', () => {
  it('page() wysyła paginację i filtr pielgrzymki oraz zwraca metadane strony', async () => {
    const { calls } = installFetch(() => pageBody([songRecord()], 2, 10, 25))

    const result = await new SongsRepository(client()).page('p1', { page: 2, perPage: 10 })

    const params = new URL(calls[0]?.url ?? '').searchParams
    expect(params.get('page')).toBe('2')
    expect(params.get('perPage')).toBe('10')
    expect(params.get('filter')).toBe('pilgrimage = "p1"')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.page).toBe(2)
      expect(result.data.perPage).toBe(10)
      expect(result.data.totalItems).toBe(25)
      expect(result.data.totalPages).toBe(3)
      expect(result.data.items[0]?.title).toBe('Barka')
    }
  })

  it('list(fresh) pobiera nowe dane mimo świeżego cache', async () => {
    let title = 'Stara'
    const { calls } = installFetch(() => listBody([songRecord({ title })]))
    const repo = new SongsRepository(client())

    await repo.list('p1')
    title = 'Nowa'
    const fresh = await repo.list('p1', { fresh: true })

    expect(calls).toHaveLength(2)
    expect(fresh.ok).toBe(true)
    if (fresh.ok) expect(fresh.data[0]?.title).toBe('Nowa')
  })

  it('page() domyślnie bierze 30 pozycji', async () => {
    const { calls } = installFetch(() => pageBody([]))

    await new PrayersRepository(client()).page('p1')

    expect(new URL(calls[0]?.url ?? '').searchParams.get('perPage')).toBe('30')
  })

  it('wyszukiwanie pieśni używa title i search_text, a cudzysłowy escapuje', async () => {
    const { calls } = installFetch(() => pageBody([]))

    await new SongsRepository(client()).page('p1', { search: 'Barka "Morska"' })

    expect(new URL(calls[0]?.url ?? '').searchParams.get('filter')).toBe(
      'pilgrimage = "p1" && (title ~ "Barka \\"Morska\\"" || search_text ~ "barka \\"morska\\"")',
    )
  })

  it('escapuje najpierw backslash, potem cudzysłów', async () => {
    const { calls } = installFetch(() => pageBody([]))

    await new SongsRepository(client()).page('p1', { search: 'a\\"' })

    const escaped = 'a\\\\\\"'
    expect(new URL(calls[0]?.url ?? '').searchParams.get('filter')).toBe(
      `pilgrimage = "p1" && (title ~ "${escaped}" || search_text ~ "${escaped}")`,
    )
  })

  it('wyszukiwanie modlitw używa title i body', async () => {
    const { calls } = installFetch(() => pageBody([prayerRecord()]))

    const result = await new PrayersRepository(client()).page('p1', { search: 'Ojcze' })

    expect(new URL(calls[0]?.url ?? '').searchParams.get('filter')).toBe(
      'pilgrimage = "p1" && (title ~ "Ojcze" || search_text ~ "ojcze")',
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data.items[0]?.body).toBe('Ojcze nasz, któryś jest w niebie')
  })

  it('page() przekazuje sort do zapytania', async () => {
    const { calls } = installFetch(() => pageBody([songRecord()]))

    await new SongsRepository(client()).page('p1', { sort: '-content_length' })

    expect(new URL(calls[0]?.url ?? '').searchParams.get('sort')).toBe('-content_length')
  })

  it('page() nie wysyła filtra wyszukiwania dla samej spacji', async () => {
    const { calls } = installFetch(() => pageBody([]))

    await new SongsRepository(client()).page('p1', { search: '   ' })

    expect(new URL(calls[0]?.url ?? '').searchParams.get('filter')).toBe('pilgrimage = "p1"')
  })

  it('bySlug pobiera rekord filtrem serwerowym, bez skanowania listy', async () => {
    const { calls } = installFetch(() => pageBody([songRecord()], 1, 1, 1))

    const result = await new SongsRepository(client()).bySlug('p1', 'barka')

    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/collections/songs/records')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "p1" && slug = "barka"')
    expect(url.searchParams.get('perPage')).toBe('1')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data.slug).toBe('barka')
    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:songs:p1:item:barka')
  })

  it('bySlug zwraca 404, gdy rekord nie istnieje', async () => {
    installFetch(() => pageBody([]))

    const result = await new PrayersRepository(client()).bySlug('p1', 'brak')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('server')
    expect(result.error.status).toBe(404)
    expect(result.error.retryable).toBe(false)
    expect(result.error.message).toBe('Nie znaleziono modlitwy.')
  })

  it('druga strona o tym samym zakresie jest obsłużona z cache bez sieci', async () => {
    const { calls } = installFetch(() => pageBody([songRecord({ title: 'Barka' })]))
    const repo = new SongsRepository(client())

    const first = await repo.page('p1')
    const second = await repo.page('p1')

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    if (first.ok) expect(first.data.items[0]?.title).toBe('Barka')
    if (second.ok) expect(second.data.items[0]?.title).toBe('Barka')
    expect(calls).toHaveLength(1)
    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:songs:p1:p1:n30:sdefault:call')
  })

  it('różne sortowania mają osobne wpisy cache', async () => {
    const { calls } = installFetch(() => pageBody([songRecord()]))
    const repo = new SongsRepository(client())

    await repo.page('p1')
    await repo.page('p1', { sort: 'title' })
    const cached = await repo.page('p1', { sort: 'title' })

    expect(calls).toHaveLength(2)
    expect(cached.ok).toBe(true)
    const keys = Object.keys(localStorage)
    expect(keys).toContain('ordynariat:web:cache:v4:songs:p1:p1:n30:sdefault:call')
    expect(keys).toContain('ordynariat:web:cache:v4:songs:p1:p1:n30:stitle:call')
  })

  it('page() łączy filtr panelu (szkic/opublikowana) z filtrem pielgrzymki', async () => {
    const { calls } = installFetch(() => pageBody([]))

    await new SongsRepository(client()).page('p1', { filter: 'is_published = false' })

    expect(new URL(calls[0]?.url ?? '').searchParams.get('filter')).toBe(
      'pilgrimage = "p1" && (is_published = false)',
    )
  })

  it("page() filtruje po kategorii i cache'uje osobno", async () => {
    const { calls } = installFetch(() => pageBody([songRecord()]))
    const repo = new SongsRepository(client())

    await repo.page('p1', { category: 'Maryjne' })
    await repo.page('p1', { category: 'Maryjne' })

    expect(calls).toHaveLength(1)
    expect(new URL(calls[0]?.url ?? '').searchParams.get('filter')).toBe(
      'pilgrimage = "p1" && category = "Maryjne"',
    )
    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:songs:p1:p1:n30:sdefault:cMaryjne')
  })

  it('categories() zwraca unikalne kategorie', async () => {
    const { calls } = installFetch(() =>
      pageBody([{ category: 'B' }, { category: 'A' }, { category: 'B' }], 1, 500, 3),
    )

    const result = await new SongsRepository(client()).categories('p1')

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data).toEqual(['A', 'B'])
    expect(new URL(calls[0]?.url ?? '').searchParams.get('fields')).toBe('category')
  })

  it('categories() współdzieli zapytanie równoległe i pobiera strony 2..N', async () => {
    const { calls } = installFetch((call) => {
      const page = Number(new URL(call.url).searchParams.get('page') ?? '1')
      if (page === 1) return pageBody([{ category: 'B' }], 1, 1000, 1200)
      return pageBody([{ category: 'A' }], 2, 1000, 1200)
    })
    const repo = new SongsRepository(client())

    const [r1, r2] = await Promise.all([repo.categories('p1'), repo.categories('p1')])

    expect(r1.ok && r2.ok).toBe(true)
    if (r1.ok && r2.ok) {
      expect(r1.data).toEqual(['A', 'B'])
      expect(r2.data).toEqual(['A', 'B'])
    }
    expect(calls).toHaveLength(2)
    const p1Params = new URL(calls[0]?.url ?? '').searchParams
    const p2Params = new URL(calls[1]?.url ?? '').searchParams
    expect(p1Params.get('perPage')).toBe('1000')
    expect(p1Params.get('skipTotal')).toBeNull()
    expect(p2Params.get('perPage')).toBe('1000')
    expect(p2Params.get('skipTotal')).toBe('1')
  })

  it('categories() i searchPage() nie ponawiają po 503 (retries: 0)', async () => {
    const { calls } = installFetch(() => pbError(503, 'busy'))
    const retryClient = createPocketBaseClient({ baseUrl: BASE, retries: 2 })
    const prayers = new PrayersRepository(retryClient)

    const catResult = await prayers.categoriesPublic()
    expect(catResult.ok).toBe(false)
    expect(calls).toHaveLength(1)

    const searchResult = await prayers.pagePublic({ search: 'a'.repeat(500) })
    expect(searchResult.ok).toBe(false)
    expect(calls).toHaveLength(2)
  })

  it('pagePublic nie wysyla filtra pielgrzymki', async () => {
    const { calls } = installFetch(() => pageBody([songRecord()]))

    const result = await new SongsRepository(client()).pagePublic()

    const params = new URL(calls[0]?.url ?? '').searchParams
    const filter = params.get('filter') ?? ''
    expect(filter).not.toContain('pilgrimage')
    expect(result.ok).toBe(true)
  })

  it('bySlugPublic filtruje wylacznie po slugu i cacheuje pod kluczem public', async () => {
    const { calls } = installFetch(() => pageBody([songRecord()], 1, 1, 1))

    const result = await new SongsRepository(client()).bySlugPublic('barka')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('filter')).toBe('slug = "barka"')
    expect(result.ok).toBe(true)
    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:songs:public:item:barka')
  })

  it('wynik wyszukiwania nie trafia do cache - drugie szukanie idzie do sieci', async () => {
    const { calls } = installFetch(() => pageBody([]))
    const repo = new PrayersRepository(client())

    await repo.page('p1', { search: 'ojcze' })
    await repo.page('p1', { search: 'ojcze' })

    expect(calls).toHaveLength(2)
    expect(Object.keys(localStorage)).toHaveLength(0)
  })

  it('bySlug w trybie offline znajduje rekord z zapisanych w cache stron listy (stale)', async () => {
    installFetch(() =>
      pageBody([songRecord({ id: 's-cache', slug: 'barka-offline', title: 'Barka Offline' })]),
    )
    const songs = new SongsRepository(client())
    const pageResult = await songs.page('p1', { page: 1, perPage: 30 })
    expect(pageResult.ok).toBe(true)

    installFetch(() => {
      throw new TypeError('Failed to fetch')
    })

    const bySlugResult = await songs.bySlug('p1', 'barka-offline')

    expect(bySlugResult.ok).toBe(true)
    if (bySlugResult.ok) {
      expect(bySlugResult.stale).toBe(true)
      expect(bySlugResult.data.title).toBe('Barka Offline')
    }
  })

  it('wyszukiwanie offline znajduje pieśń po słowie z tekstu zwrotek (lines[].text)', async () => {
    installFetch(() =>
      pageBody([
        songRecord({
          id: 's-wiatr',
          slug: 'piesn-o-drodze',
          title: 'Pieśń o drodze',
          lines: [{ text: 'Niesie nas wiatru podmuch', chords: '' }],
        }),
      ]),
    )
    const songs = new SongsRepository(client())
    const warm = await songs.page('p1', { page: 1, perPage: 30 })
    expect(warm.ok).toBe(true)

    installFetch(() => {
      throw new TypeError('Failed to fetch')
    })

    const result = await songs.page('p1', { page: 1, perPage: 30, search: 'wiatr' })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.stale).toBe(true)
      expect(result.data.items.map((item) => item.slug)).toEqual(['piesn-o-drodze'])
    }
  })

  it('wyszukiwanie offline znajduje frazę przez przecinek i koniec wersu, jak serwer', async () => {
    installFetch(() =>
      pageBody([
        songRecord({
          id: 's-stanal',
          slug: 'pan-kiedys',
          title: 'Pan kiedyś',
          lines: [
            { text: 'Pan kiedyś stanął,', chords: '' },
            { text: 'nad brzegiem jeziora', chords: '' },
          ],
        }),
      ]),
    )
    const songs = new SongsRepository(client())
    const warm = await songs.page('p1', { page: 1, perPage: 30 })
    expect(warm.ok).toBe(true)

    installFetch(() => {
      throw new TypeError('Failed to fetch')
    })

    const result = await songs.page('p1', { page: 1, perPage: 30, search: 'stanął nad' })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.stale).toBe(true)
      expect(result.data.items.map((item) => item.slug)).toEqual(['pan-kiedys'])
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

const newsRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  pilgrimage: 'p1',
  title: 'Zbiórka',
  body: 'Zbiórka o 8:00',
  is_published: true,
  published_at: '2026-08-01 08:00:00.000Z',
  ...overrides,
})

const personRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 'o1',
  pilgrimage: 'p1',
  name: 'Jan Kowalski',
  role: 'przewodnik',
  ...overrides,
})

describe('ogłoszenia i osoby/kontakty', () => {
  it('lista ogłoszeń filtruje po pielgrzymce i korzysta z cache', async () => {
    const { calls } = installFetch(() => listBody([newsRecord()]))

    const result = await new NewsRepository(client()).list('p1')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "p1"')
    expect(url.searchParams.get('perPage')).toBe('100')
    expect(result.ok && result.data[0]?.title).toBe('Zbiórka')
    expect(Object.keys(localStorage)).toContain('ordynariat:web:cache:v4:news:p1')
  })

  it('zapis ogłoszenia wysyła nazwy pól z bazy', async () => {
    const { calls } = installFetch(() => jsonResponse(newsRecord({ is_published: false })))

    const result = await new NewsRepository(client()).create({
      pilgrimage: 'p1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      isPublished: false,
      publishedAt: '2026-08-01T08:00:00Z',
    })

    expect(result.ok).toBe(true)
    expect(calls[0]?.body).toMatchObject({
      pilgrimage: 'p1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      is_published: false,
      published_at: '2026-08-01T08:00:00Z',
    })
  })

  it('osoby/kontakty nie trafiają do cache i wysyłają snake_case', async () => {
    const { calls } = installFetch(() => jsonResponse(personRecord()))

    const result = await new PeopleRepository(client()).create({
      pilgrimage: 'p1',
      name: 'Jan Kowalski',
      role: 'przewodnik',
      email: 'jan@example.com',
    })

    expect(result.ok).toBe(true)
    expect(Object.keys(localStorage)).toHaveLength(0)
    expect(calls[0]?.body).toEqual({
      pilgrimage: 'p1',
      name: 'Jan Kowalski',
      role: 'przewodnik',
      email: 'jan@example.com',
    })
  })

  it('lista osób filtruje po pielgrzymce i nie zapisuje cache', async () => {
    const { calls } = installFetch(() => listBody([personRecord()]))

    const result = await new PeopleRepository(client()).list('p1')

    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "p1"')
    expect(url.searchParams.get('perPage')).toBe('100')
    expect(result.ok && result.data[0]?.name).toBe('Jan Kowalski')
    expect(Object.keys(localStorage)).toHaveLength(0)
  })
})

describe('komplet repozytoriów', () => {
  it('createRepositories daje repozytorium na każdą kolekcję', () => {
    const repositories = createRepositories(client())

    expect(repositories.songs).toBeInstanceOf(SongsRepository)
    expect(repositories.news).toBeInstanceOf(NewsRepository)
    expect(repositories.people).toBeInstanceOf(PeopleRepository)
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

  it('konflikt wersji kończy się błędem 409 bez nadpisania rekordu', async () => {
    const { calls } = installFetch(() => pbError(409))

    const result = await new ParticipantsRepository(client()).updateAdmin(
      'u1',
      { status: 'confirmed' },
      '2026-01-01 10:00:00.000Z',
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.status).toBe(409)
    expect(result.error.retryable).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.headers['X-Expected-Updated-At']).toBe('2026-01-01 10:00:00.000Z')
  })

  it('updateAdmin bez wersji nie wymusza sprawdzenia konfliktu', async () => {
    const { calls } = installFetch(() => jsonResponse(participantRecord({ status: 'confirmed' })))

    await new ParticipantsRepository(client()).updateAdmin('u1', { status: 'confirmed' })

    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.headers['X-Expected-Updated-At']).toBeUndefined()
  })

  it('repozytoria treści przekazują wersję rekordu do nagłówka', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({
        id: 's1',
        pilgrimage: 'p1',
        slug: 'barka',
        title: 'Barka',
        lines: [],
        is_published: true,
      }),
    )

    const result = await new SongsRepository(client()).update(
      's1',
      { title: 'Barka 2' },
      { expectedUpdatedAt: '2026-02-02 10:00:00.000Z' },
    )

    expect(result.ok).toBe(true)
    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.headers['X-Expected-Updated-At']).toBe('2026-02-02 10:00:00.000Z')
  })

  it('updateDisabledFeatures wysyła tylko flagi grupy z wersją rekordu (ADR-0093)', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'g1', pilgrimage: 'p1', name: 'A', disabled_features: ['chat'] }),
    )

    const result = await new GroupsRepository(client()).updateDisabledFeatures(
      'g1',
      ['chat'],
      '2026-02-02 10:00:00.000Z',
    )

    expect(result.ok && result.data.disabledFeatures).toEqual(['chat'])
    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.url).toContain('/api/collections/groups/records/g1')
    expect(calls[0]?.body).toEqual({ disabled_features: ['chat'] })
    expect(calls[0]?.headers['X-Expected-Updated-At']).toBe('2026-02-02 10:00:00.000Z')
  })

  it('po udanym zapisie unieważnia cache kolekcji w swojej aplikacji', async () => {
    installFetch(() =>
      jsonResponse({
        id: 's1',
        pilgrimage: 'p1',
        slug: 'barka',
        title: 'Barka 2',
        lines: [],
        is_published: true,
      }),
    )
    const key = cacheKey(COLLECTIONS.songs, 'p1', 'admin')
    const other = cacheKey(COLLECTIONS.songs, 'p1', 'web')
    localStorage.setItem(key, '{"data":[],"updatedAt":1}')
    localStorage.setItem(other, '{"data":[],"updatedAt":1}')

    const repositories = createRepositories(createPocketBaseClient({ baseUrl: BASE, retries: 0 }), 'admin')
    await repositories.songs.update('s1', { title: 'Barka 2' })

    expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem(other)).not.toBeNull()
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

describe('anonimowe opinie (feedback)', () => {
  const feedbackRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'fb1',
    source: 'anonymous_survey',
    category: 'suggestion',
    message: 'Więcej wody na postojach',
    song_slug: '',
    song_title: '',
    university: '',
    university_other: '',
    gender: '',
    age: '',
    created: '2026-01-01 10:00:00.000Z',
    updated: '2026-01-01 10:00:00.000Z',
    ...overrides,
  })

  it('wysyła opinie bez relacji do użytkownika i mapuje odpowiedź', async () => {
    const { calls } = installFetch(() => jsonResponse(feedbackRecord()))

    const result = await new FeedbackRepository(client()).create({
      source: 'anonymous_survey',
      category: 'suggestion',
      message: 'Więcej wody na postojach',
    })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data.category).toBe('suggestion')
    expect(calls[0]?.method).toBe('POST')
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/collections/feedback/records')
    const body = calls[0]?.body as Record<string, unknown>
    expect(body).toEqual({
      source: 'anonymous_survey',
      category: 'suggestion',
      message: 'Więcej wody na postojach',
    })
    expect(body.user).toBeUndefined()
    expect(body.pilgrimage).toBeUndefined()
    expect(Object.keys(localStorage)).toHaveLength(0)
  })

  it('ankieta wysyła token sesji, zgłoszenie pieśni pozostaje bez tokenu', async () => {
    const survey = installFetch(() => jsonResponse(feedbackRecord()))
    const pb = client()
    pb.setToken('token-123')

    await new FeedbackRepository(pb).create({
      source: 'anonymous_survey',
      category: 'suggestion',
      message: 'Więcej wody na postojach',
    })

    expect(survey.calls[0]?.headers.Authorization).toBe('token-123')

    const report = installFetch(() =>
      jsonResponse(feedbackRecord({ source: 'song_report', category: 'song_report' })),
    )

    await new FeedbackRepository(pb).create({
      source: 'song_report',
      category: 'song_report',
      message: 'Błędny akord',
    })

    expect(report.calls[0]?.headers.Authorization).toBeUndefined()
  })

  it('mapuje pola snake_case i zamienia pusty select na brak wartości', async () => {
    installFetch(() =>
      jsonResponse(
        feedbackRecord({
          source: 'song_report',
          category: 'song_report',
          song_slug: 'barka',
          song_title: 'Barka',
          university: 'wat',
          university_other: '',
          gender: 'not_specified',
          age: '25_34',
        }),
      ),
    )

    const result = await new FeedbackRepository(client()).create({
      source: 'song_report',
      category: 'song_report',
      message: 'Błędny akord',
      songSlug: 'barka',
      songTitle: 'Barka',
      university: 'wat',
      gender: 'not_specified',
      age: '25_34',
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.songSlug).toBe('barka')
      expect(result.data.songTitle).toBe('Barka')
      expect(result.data.university).toBe('wat')
      expect(result.data.universityOther).toBeUndefined()
      expect(result.data.gender).toBe('not_specified')
      expect(result.data.age).toBe('25_34')
    }
  })

  it('settings: brak rekordu oznacza opinie wyłączone', async () => {
    const { calls } = installFetch(() => listBody([]))

    const result = await new FeedbackRepository(client()).settings()

    expect(result).toEqual({ ok: true, data: { anonymousEnabled: false } })
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/collections/feedback_settings/records')
    expect(url.searchParams.get('perPage')).toBe('1')
    expect(url.searchParams.get('fields')).toBe('id,anonymous_enabled')
  })

  it('settings: rekord z flagą true włącza formularz', async () => {
    installFetch(() => listBody([{ id: 'fs1', anonymous_enabled: true }]))

    const result = await new FeedbackRepository(client()).settings()

    expect(result).toEqual({ ok: true, data: { anonymousEnabled: true } })
  })

  it('jest częścią kompletu repozytoriów', () => {
    expect(createRepositories(client()).feedback).toBeInstanceOf(FeedbackRepository)
  })
})

describe('opinie anonimowe: lista i przełącznik dla panelu admina', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 'fb1',
    source: 'anonymous_survey',
    category: 'suggestion',
    message: 'Więcej wody na postojach',
    song_slug: '',
    song_title: '',
    university: '',
    university_other: '',
    gender: '',
    age: '',
    created: '2026-01-01 10:00:00.000Z',
    updated: '2026-01-01 10:00:00.000Z',
    ...overrides,
  })

  it('listuje tylko anonimowe ankiety, najnowsze pierwsze', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ page: 1, perPage: 20, totalItems: 1, totalPages: 1, items: [row()] }),
    )

    const result = await new FeedbackRepository(client()).listPage({ page: 1 })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data.items.map((item) => item.message)).toEqual(['Więcej wody na postojach'])
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/collections/feedback/records')
    expect(url.searchParams.get('filter')).toBe('source = "anonymous_survey"')
    expect(url.searchParams.get('sort')).toBe('-created')
  })

  it('zmienia istniejący przełącznik (PATCH na rekord ustawień)', async () => {
    const { calls } = installFetch((call) =>
      call.method === 'GET'
        ? jsonResponse({ page: 1, perPage: 1, totalItems: 1, totalPages: 1, items: [{ id: 'set1' }] })
        : jsonResponse({ id: 'set1', anonymous_enabled: true }),
    )

    const result = await new FeedbackRepository(client()).setAnonymousEnabled(true)

    expect(result.ok && result.data.anonymousEnabled).toBe(true)
    expect(calls[1]?.method).toBe('PATCH')
    expect(new URL(calls[1]?.url ?? '').pathname).toBe('/api/collections/feedback_settings/records/set1')
    expect(calls[1]?.body).toEqual({ anonymous_enabled: true })
  })

  it('tworzy rekord ustawień, gdy go jeszcze nie ma (POST)', async () => {
    const { calls } = installFetch((call) =>
      call.method === 'GET'
        ? jsonResponse({ page: 1, perPage: 1, totalItems: 0, totalPages: 0, items: [] })
        : jsonResponse({ id: 'set2', anonymous_enabled: true }),
    )

    const result = await new FeedbackRepository(client()).setAnonymousEnabled(true)

    expect(result.ok && result.data.anonymousEnabled).toBe(true)
    expect(calls[1]?.method).toBe('POST')
    expect(calls[1]?.body).toEqual({ anonymous_enabled: true })
  })
})

describe('użytkownicy (akcje zbiorcze)', () => {
  it('remove wysyła DELETE na rekord użytkownika', async () => {
    const { calls } = installFetch(() => emptyResponse(204))

    const result = await new UsersRepository(client()).remove('u1')

    expect(result.ok).toBe(true)
    expect(calls[0]?.method).toBe('DELETE')
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/collections/users/records/u1')
  })

  it('staffLoginCode wysyła POST z userId i mapuje odpowiedź (ADR-0097)', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ otpId: 'otp1', code: '123456', expiresAt: '2026-12-15T12:15:00.000Z' }),
    )

    const result = await new UsersRepository(client()).staffLoginCode('u1')

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data).toEqual({
        otpId: 'otp1',
        code: '123456',
        expiresAt: '2026-12-15T12:15:00.000Z',
      })
    }
    expect(calls[0]?.method).toBe('POST')
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/ordynariat/staff/login-code')
    expect(calls[0]?.body).toEqual({ userId: 'u1' })
  })

  it('staffLoginCode odrzuca uszkodzoną odpowiedź serwera', async () => {
    installFetch(() => jsonResponse({ otpId: 'otp1', code: 'nie-kod' }))

    const result = await new UsersRepository(client()).staffLoginCode('u1')

    expect(result.ok).toBe(false)
  })

  it('create wysyła POST z e-mailem i domyślną rolą user', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'u9', email: 'n@example.com', role: 'user', assigned_pilgrimage: '' }),
    )

    const result = await new UsersRepository(client()).create({ email: 'n@example.com' })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.email).toBe('n@example.com')
      expect(result.data.role).toBe('user')
    }
    expect(calls[0]?.method).toBe('POST')
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/collections/users/records')
    expect(calls[0]?.body).toMatchObject({ email: 'n@example.com', role: 'user' })
  })

  it('create przekazuje rolę admin i pielgrzymkę gdy podane', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'u9', email: 'a@example.com', role: 'admin', assigned_pilgrimage: 'p1' }),
    )

    const result = await new UsersRepository(client()).create({
      email: 'a@example.com',
      name: 'Anna',
      role: 'admin',
      assignedPilgrimage: 'p1',
    })

    expect(result.ok).toBe(true)
    expect(calls[0]?.body).toMatchObject({
      email: 'a@example.com',
      name: 'Anna',
      role: 'admin',
      assigned_pilgrimage: 'p1',
    })
  })

  it('create przekazuje rolę opiekuna z grupą gdy podane', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'u9', email: 'o@example.com', role: 'opiekun', assigned_pilgrimage: 'p1' }),
    )

    const result = await new UsersRepository(client()).create({
      email: 'o@example.com',
      role: 'opiekun',
      assignedPilgrimage: 'p1',
      guardianGroup: 'g1',
    })

    expect(result.ok).toBe(true)
    expect(calls[0]?.body).toMatchObject({
      email: 'o@example.com',
      role: 'opiekun',
      assigned_pilgrimage: 'p1',
      guardian_group: 'g1',
    })
  })

  it('create zwraca błąd walidacji gdy serwer odeśle uszkodzony rekord', async () => {
    installFetch(() => jsonResponse({ id: 'u9', email: 123 }))

    const result = await new UsersRepository(client()).create({ email: 'n@example.com' })

    expect(result.ok).toBe(false)
  })

  it('publicSignupOptions cacheuje publiczną listę pielgrzymek i działa offline po pierwszym pobraniu', async () => {
    const repo = new PilgrimagesRepository(client())
    installFetch(() =>
      jsonResponse({
        items: [
          {
            id: 'p1',
            name: 'Pielgrzymka 2027',
            slug: '2027',
            start_date: '2027-08-05',
            end_date: '2027-08-14',
            enrollment_open: true,
          },
        ],
      }),
    )

    const online = await repo.publicSignupOptions()
    expect(online.ok).toBe(true)

    installFetch(() => {
      throw new TypeError('offline')
    })

    const offline = await repo.publicSignupOptions()
    expect(offline.ok).toBe(true)
    if (offline.ok) {
      expect(offline.data[0]?.id).toBe('p1')
    }
  })

  it('wyszukiwanie w śpiewniku offline filtruje lokalnie z wczytanego wcześniej cache strony', async () => {
    const repo = new SongsRepository(client())
    installFetch(() =>
      listBody([
        songRecord({ id: 's1', slug: 'barka', title: 'Barka' }),
        songRecord({ id: 's2', slug: 'chwalmy', title: 'Chwalmy Pana' }),
      ]),
    )

    const first = await repo.page('p1', { page: 1, perPage: 30 })
    expect(first.ok).toBe(true)

    installFetch(() => {
      throw new TypeError('offline')
    })

    const searched = await repo.page('p1', { page: 1, perPage: 30, search: 'barka' })
    expect(searched.ok).toBe(true)
    if (searched.ok) {
      expect(searched.data.items).toHaveLength(1)
      expect(searched.data.items[0]?.slug).toBe('barka')
    }
  })
})

describe('drive_links', () => {
  it('pobiera wszystkie strony, nie tylko pierwszą setkę', async () => {
    const record = (id: string) => ({
      id,
      pilgrimage: 'p1',
      description: `Link ${id}`,
      url: `https://example.com/${id}`,
      groups: [],
      sort_order: 1,
      created: '2026-01-01 00:00:00.000Z',
      updated: '2026-01-01 00:00:00.000Z',
    })
    const first = Array.from({ length: 200 }, (_, i) => record(`d${i}`))
    const second = [record('d200')]
    const { calls } = installFetch((call) => {
      const page = Number(new URL(call.url).searchParams.get('page') ?? '1')
      return jsonResponse({
        page,
        perPage: 200,
        totalItems: 201,
        totalPages: 2,
        items: page === 1 ? first : second,
      })
    })

    const result = await new DriveLinksRepository(client()).list('p1')

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data).toHaveLength(201)
    expect(calls).toHaveLength(2)
    expect(new URL(calls[1]?.url ?? '').searchParams.get('page')).toBe('2')
  })
})

describe('domyślne sortowanie po sort_order (#500)', () => {
  it('dodaje domyślny sort po sort_order i pozwala go nadpisać', async () => {
    const { calls } = installFetch(() => listBody([]))
    const pb = client()

    await new SongsRepository(pb).page('p1')
    await new PrayersRepository(pb).page('p1')
    await new EventsRepository(pb).list('p1')
    await new MapRoutesRepository(pb).list('p1')
    await new PeopleRepository(pb).list('p1')
    await new GroupsRepository(pb).list('p1')
    await new SongsRepository(pb).page('p1', { sort: 'title' })

    const sorts = calls.map((call) => new URL(call.url).searchParams.get('sort'))
    expect(sorts).toEqual([
      'sort_order,title',
      'sort_order,title',
      'sort_order,starts_at',
      'sort_order,name',
      'sort_order,name',
      'sort_order,name',
      'title',
    ])
  })
})

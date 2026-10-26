/**
 * Handlery MSW dla kontraktów API (T-05).
 *
 * - Odpowiedzi buduje `pbList()` w DOKŁADNYM kształcie PocketBase
 *   (`page`, `perPage`, `totalItems`, `totalPages`, `items`).
 * - Dane pochodzą z `tests/mocks/fixtures/pilgrimage-api.json` (surowe
 *   rekordy snake_case) - żadnych wymyślonych adresów spoza `example.com`.
 * - Kolekcje biorą się ze stałej `COLLECTIONS` (`@ordynariat/shared`) -
 *   nie tworzymy kolekcji, których tam nie ma.
 * - Warianty błędów (`handlersTimeout`, `handlersUnauthorized`, ...) służą
 *   do nadpisywania domyślnych handlerów przez `server.use()` w pojedynczych
 *   testach (izolacja - brak globalnych "trybów awarii").
 */
import { COLLECTIONS } from '@ordynariat/shared'
import { delay, http, HttpResponse } from 'msw'
import type { HttpHandler } from 'msw'
import fixture from './fixtures/pilgrimage-api.json'

/** Dokładny kształt odpowiedzi listy PocketBase. */
export interface PocketBaseListResponse<T> {
  page: number
  perPage: number
  totalItems: number
  totalPages: number
  items: T[]
}

/** Buduje odpowiedź listy w kształcie PocketBase. */
export const pbList = <T>(
  items: T[],
  overrides?: Partial<PocketBaseListResponse<T>>,
): PocketBaseListResponse<T> => ({
  page: 1,
  perPage: items.length > 0 ? items.length : 30,
  totalItems: items.length,
  totalPages: 1,
  items,
  ...overrides,
})

type FixtureKey = keyof typeof fixture

/** Rekordy fikstury dla kolekcji (pusta lista, gdy brak wpisu). */
const fixtureItems = (collection: string): unknown[] => {
  const entry = (fixture as Record<string, unknown>)[collection] as { items?: unknown } | undefined
  return Array.isArray(entry?.items) ? (entry.items as unknown[]) : []
}

/** Identyfikator rekordu (do obsługi `view` / `PATCH`). */
const recordId = (record: unknown): string | null => {
  if (typeof record === 'object' && record !== null && 'id' in record) {
    const id = (record as { id?: unknown }).id
    return typeof id === 'string' ? id : null
  }
  return null
}

const listRoute = (collection: string): string => `*/api/collections/${collection}/records`

const itemRoute = (collection: string): string => `*/api/collections/${collection}/records/:id`

/** Kolekcje z domyślnymi handlerami listy (treści + uczestnicy + użytkownicy). */
const LIST_COLLECTIONS: FixtureKey[] = [
  COLLECTIONS.pilgrimages as FixtureKey,
  COLLECTIONS.songs as FixtureKey,
  COLLECTIONS.prayers as FixtureKey,
  COLLECTIONS.planDays as FixtureKey,
  COLLECTIONS.events as FixtureKey,
  COLLECTIONS.mapPoints as FixtureKey,
  COLLECTIONS.participants as FixtureKey,
  COLLECTIONS.users as FixtureKey,
]

/** Fałszywy token JWT (`header.payload.signature`) - podpis nie jest sprawdzany. */
const fakeJwtFor = (userId: string): string => {
  const encode = (value: string): string =>
    Buffer.from(value, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
  return `${encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${encode(JSON.stringify({ id: userId, exp }))}.podpis-testowy`
}

const userRecord = (): Record<string, unknown> => {
  const items = fixtureItems(COLLECTIONS.users)
  const first = items.length > 0 ? items[0] : null
  if (first !== null && typeof first === 'object' && !Array.isArray(first)) {
    return first as Record<string, unknown>
  }
  return { id: 'u1', email: 'jan.przykladowy@example.com', role: 'user' }
}

/** Domyślne handlery: listy, pojedyncze rekordy, zapis uczestnika, OTP. */
export const handlers: HttpHandler[] = [
  ...LIST_COLLECTIONS.flatMap((collection): HttpHandler[] => [
    http.get(listRoute(collection), () => HttpResponse.json(pbList(fixtureItems(collection)))),
    http.get(itemRoute(collection), ({ params }) => {
      const found = fixtureItems(collection).find((item) => recordId(item) === params.id)
      if (!found) return HttpResponse.json({ code: 404, message: 'Not found.', data: {} }, { status: 404 })
      return HttpResponse.json(found)
    }),
  ]),

  // Zapis na pielgrzymkę (uczestnik) - echo ciała z nadanym id.
  http.post(listRoute(COLLECTIONS.participants), async ({ request }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (body === null || typeof body !== 'object') {
      return HttpResponse.json({ code: 400, message: 'Invalid body.', data: {} }, { status: 400 })
    }
    return HttpResponse.json({ id: 'pt-nowy', collectionName: COLLECTIONS.participants, ...body })
  }),

  // Edycja uczestnika - scalenie z rekordem z fikstury.
  http.patch(itemRoute(COLLECTIONS.participants), async ({ params, request }) => {
    const found = fixtureItems(COLLECTIONS.participants).find((item) => recordId(item) === params.id)
    if (found === undefined || typeof found !== 'object' || found === null) {
      return HttpResponse.json({ code: 404, message: 'Not found.', data: {} }, { status: 404 })
    }
    const patch = (await request.json().catch(() => null)) as Record<string, unknown> | null
    return HttpResponse.json({ ...(found as Record<string, unknown>), ...(patch ?? {}) })
  }),

  // Żądanie kodu OTP - odpowiedź NIGDY nie zawiera kodu (ADR-0010 § 9).
  http.post(`*/api/collections/${COLLECTIONS.users}/request-otp`, () =>
    HttpResponse.json({ otpId: 'otp-test-1' }),
  ),

  // Logowanie kodem OTP.
  http.post(`*/api/collections/${COLLECTIONS.users}/auth-with-otp`, () => {
    const record = userRecord()
    const id = typeof record.id === 'string' ? record.id : 'u1'
    return HttpResponse.json({ token: fakeJwtFor(id), record })
  }),
]

/** Opóźniona odpowiedź (> 3 s) - do testu limitu czasu (domyślny timeout to 3 s). */
export const handlersTimeout: HttpHandler[] = [
  http.all('*/api/*', async () => {
    await delay(5000)
    return HttpResponse.json(pbList([]))
  }),
]

/** Brak tokenu / wygasła sesja. */
export const handlersUnauthorized: HttpHandler[] = [
  http.all('*/api/*', () =>
    HttpResponse.json({ code: 401, message: 'Missing or invalid token.', data: {} }, { status: 401 }),
  ),
]

/** Reguła dostępu odrzuca operację. */
export const handlersForbidden: HttpHandler[] = [
  http.all('*/api/*', () =>
    HttpResponse.json({ code: 403, message: 'Access denied.', data: {} }, { status: 403 }),
  ),
]

/** Awaria po stronie serwera (GET jest ponawiane, zapis - nie). */
export const handlersServerError: HttpHandler[] = [
  http.all('*/api/*', () =>
    HttpResponse.json({ code: 500, message: 'Something went wrong.', data: {} }, { status: 500 }),
  ),
]

/** Błąd walidacji - `data` wskazuje pola (`email`, `first_name`). */
export const handlersValidationError: HttpHandler[] = [
  http.all('*/api/*', () =>
    HttpResponse.json(
      {
        code: 400,
        message: 'Failed to create record.',
        data: {
          email: { code: 400, message: 'Pole jest wymagane.' },
          first_name: { code: 400, message: 'Pole jest wymagane.' },
        },
      },
      { status: 400 },
    ),
  ),
]

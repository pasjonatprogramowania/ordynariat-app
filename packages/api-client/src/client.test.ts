import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import { ApiError } from './http.js'
import { fakeJwt, installFetch, jsonResponse, pbError } from './testing.js'

const BASE = 'http://pb.test'

const client = (options: { onUnauthorized?: () => void } = {}) =>
  createPocketBaseClient({ baseUrl: BASE, retries: 2, retryDelaysMs: [0, 0], ...options })

/** Klient rzuca `ApiError` - test wyłuskuje go z obietnicy. */
const apiError = async (promise: Promise<unknown>): Promise<ApiError> => {
  try {
    await promise
  } catch (error) {
    return error as ApiError
  }
  throw new Error('oczekiwano błędu, a żądanie się powiodło')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PocketBaseClient', () => {
  describe('pliki chronione (token plików, nie token sesji)', () => {
    const nowS = () => Math.floor(Date.now() / 1000)

    it('fileUrl podpisuje adres tokenem plików z POST /api/files/token', async () => {
      const fileToken = fakeJwt({ type: 'file', exp: nowS() + 180 })
      const { calls } = installFetch(() => jsonResponse({ token: fileToken }))
      const api = client()
      api.setToken('session-token')

      await api.ensureFileToken()

      expect(calls[0]?.url).toContain('/api/files/token')
      expect(calls[0]?.method).toBe('POST')
      expect(calls[0]?.headers.Authorization).toBe('session-token')
      const url = new URL(api.fileUrl('chat_messages', 'm1', 'file0_abcdefghij.bin'))
      expect(url.searchParams.get('token')).toBe(fileToken)
    })

    it('brak tokenu plików nie wstawia tokenu sesji do URL', async () => {
      installFetch(() => pbError(500, 'boom'))
      const api = client()
      api.setToken('session-token')

      await api.ensureFileToken()

      const url = new URL(api.fileUrl('chat_messages', 'm1', 'file0_abcdefghij.bin'))
      expect(url.searchParams.has('token')).toBe(false)
    })

    it('token plików żyje 180 s: bliski wygaśnięcia jest odświeżany, świeży używany ponownie', async () => {
      let exp = nowS() + 10
      const { calls } = installFetch(() => jsonResponse({ token: fakeJwt({ type: 'file', exp }) }))
      const api = client()
      api.setToken('session-token')

      await api.ensureFileToken()
      exp = nowS() + 180
      await api.ensureFileToken()
      await api.ensureFileToken()

      expect(calls).toHaveLength(2)
    })

    it('zmiana sesji unieważnia token plików', async () => {
      const { calls } = installFetch(() =>
        jsonResponse({ token: fakeJwt({ type: 'file', exp: nowS() + 180 }) }),
      )
      const api = client()
      api.setToken('a')
      await api.ensureFileToken()
      api.setToken('b')
      await api.ensureFileToken()
      expect(calls.map((c) => c.headers.Authorization)).toEqual(['a', 'b'])
    })
  })

  it('wysyła filtr i paginację w zapytaniu', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ page: 1, perPage: 200, totalItems: 0, totalPages: 0, items: [] }),
    )

    await client().list('songs', { query: { filter: 'pilgrimage = "p1"', perPage: 200 } })

    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/collections/songs/records')
    expect(url.searchParams.get('filter')).toBe('pilgrimage = "p1"')
    expect(url.searchParams.get('perPage')).toBe('200')
  })

  it('dokłada token do nagłówka Authorization', async () => {
    const { calls } = installFetch(() => jsonResponse({ items: [] }))
    const api = client()
    api.setToken('token-123')

    await api.list('pilgrimages')

    expect(calls[0]?.headers.Authorization).toBe('token-123')
  })

  it('logClientEvent dokłada token sesji (endpoint wymaga roli admin)', async () => {
    const { calls } = installFetch(() => jsonResponse({ logged: true }))
    const api = client()
    api.setToken('token-123')

    await api.logClientEvent({ action: 'access_log.view' })

    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.headers.Authorization).toBe('token-123')
  })

  it('deleteParticipantAccount dokłada token sesji', async () => {
    const { calls } = installFetch(() => jsonResponse({ deleted: true }))
    const api = client()
    api.setToken('token-123')

    await api.deleteParticipantAccount({ participantId: 'p1', confirmationName: 'Jan' })

    expect(calls[0]?.headers.Authorization).toBe('token-123')
  })

  it('wysyła wersję rekordu w nagłówku X-Expected-Updated-At', async () => {
    const { calls } = installFetch(() => jsonResponse({ id: 'p1' }))

    await client().update(
      'pilgrimages',
      'p1',
      { name: 'Nowa nazwa' },
      { expectedUpdatedAt: '2026-02-02 10:00:00.000Z' },
    )

    expect(calls[0]?.method).toBe('PATCH')
    expect(calls[0]?.headers['X-Expected-Updated-At']).toBe('2026-02-02 10:00:00.000Z')
  })

  it('nie wysyła nagłówka wersji, gdy klient jej nie podał', async () => {
    const { calls } = installFetch(() => jsonResponse({ id: 'p1' }))

    await client().update('pilgrimages', 'p1', { name: 'Nowa nazwa' })

    expect(calls[0]?.headers['X-Expected-Updated-At']).toBeUndefined()
  })

  it('mapuje 409 na konflikt edycji bez ponawiania', async () => {
    const { calls } = installFetch(() => pbError(409))

    const error = await apiError(
      client().update('pilgrimages', 'p1', { name: 'X' }, { expectedUpdatedAt: 'stara-wersja' }),
    )

    expect(error.status).toBe(409)
    expect(error.retryable).toBe(false)
    expect(error.message).toBe('Rekord zmienił się na innym urządzeniu. Odśwież dane i spróbuj ponownie.')
    expect(calls).toHaveLength(1)
  })

  it('mapuje błąd 400 na czytelny komunikat walidacji', async () => {
    installFetch(() => pbError(400, { email: { code: 'validation_invalid_email', message: 'invalid' } }))

    const error = await apiError(client().create('participants', { email: 'zly' }))

    expect(error.status).toBe(400)
    expect(error.kind).toBe('validation')
    expect(error.field).toBe('email')
    expect(error.message).toBe('Niektóre dane są nieprawidłowe. Popraw zaznaczone pola.')
  })

  it('błąd pola: serverMessage z kodu walidacji PocketBase po polsku', async () => {
    installFetch(() =>
      pbError(400, { email: { code: 'validation_not_unique', message: 'Value must be unique.' } }),
    )

    const error = await apiError(client().create('users', { email: 'zajety@example.com' }))

    expect(error.field).toBe('email')
    expect(error.serverMessage).toBe('Ten adres e-mail jest już używany.')
  })

  it('błąd pola: niepoprawny e-mail ma czytelny komunikat', async () => {
    installFetch(() =>
      pbError(400, { email: { code: 'validation_is_email', message: 'Must be a valid email address.' } }),
    )

    const error = await apiError(client().create('users', { email: 'zly' }))

    expect(error.serverMessage).toBe('Podaj poprawny adres e-mail.')
  })

  it('mapuje błąd 403 na zabroniony dostęp', async () => {
    installFetch(() => pbError(403))

    const error = await apiError(client().list('participants'))

    expect(error.kind).toBe('forbidden')
    expect(error.message).toBe('Brak uprawnień do tej operacji.')
    expect(error.retryable).toBe(false)
  })

  it('obsługuje 429 jako błąd powtarzalny', async () => {
    installFetch(() => pbError(429))

    const error = await apiError(client().list('songs'))

    expect(error.status).toBe(429)
    expect(error.retryable).toBe(true)
    expect(error.message).toBe('Zbyt wiele prób. Odczekaj do 1 minuty i spróbuj ponownie.')
  })

  it('429 z czasem z serwera (hook OTP) pokazuje ten czas użytkownikowi', async () => {
    installFetch(() =>
      jsonResponse({ code: 429, message: 'Odczekaj 42 s i poproś o nowy kod.', data: {} }, 429),
    )

    const error = await apiError(client().list('songs'))

    expect(error.message).toBe('Odczekaj 42 s i poproś o nowy kod.')
  })

  it('wywołuje onUnauthorized po odpowiedzi 401', async () => {
    installFetch(() => pbError(401))
    const onUnauthorized = vi.fn()

    await client({ onUnauthorized })
      .list('users')
      .catch(() => undefined)

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('NEGATYWNY: brak sieci, timeout i 5xx nie wylogowują (tylko prawdziwy 401)', async () => {
    const onUnauthorized = vi.fn()

    // Brak sieci.
    installFetch(() => {
      throw new Error('sieć niedostępna')
    })
    await client({ onUnauthorized })
      .list('songs')
      .catch(() => undefined)
    expect(onUnauthorized).not.toHaveBeenCalled()

    // Timeout (przerwane żądanie).
    installFetch(() => {
      const error = new Error('przerwane')
      error.name = 'AbortError'
      throw error
    })
    await client({ onUnauthorized })
      .list('songs')
      .catch(() => undefined)
    expect(onUnauthorized).not.toHaveBeenCalled()

    // Błąd serwera 500 (z ponowieniami).
    installFetch(() => pbError(500))
    await client({ onUnauthorized })
      .list('songs')
      .catch(() => undefined)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('ponawia żądanie GET po błędzie serwera (1 + 2 ponowienia)', async () => {
    const { calls } = installFetch(() => pbError(500))

    await client()
      .list('songs')
      .catch(() => undefined)

    expect(calls).toHaveLength(3)
  })

  it('nie ponawia żądania zapisującego', async () => {
    const { calls } = installFetch(() => pbError(500))

    await client()
      .create('participants', {})
      .catch(() => undefined)

    expect(calls).toHaveLength(1)
  })

  it('mapuje przerwane żądanie na timeout', async () => {
    const { calls } = installFetch(() => {
      const error = new Error('przerwane')
      error.name = 'AbortError'
      throw error
    })

    const error = await apiError(client().list('songs'))

    expect(error.kind).toBe('timeout')
    expect(error.retryable).toBe(true)
    // 1 wywołanie + 2 ponowienia (ADR-0014 § 11.3).
    expect(calls).toHaveLength(3)
  })

  it('wysyła kod OTP i zwraca identyfikator bez kodu', async () => {
    const { calls } = installFetch(() => jsonResponse({ otpId: 'otp-1' }))

    const result = await client().requestOtp({ email: 'jan@example.com' })

    expect(result).toEqual({ otpId: 'otp-1' })
    expect(calls[0]?.url).toContain('/api/collections/users/request-otp')
    expect(calls[0]?.body).toEqual({ email: 'jan@example.com' })
  })

  it('bez adresu serwera zwraca błąd konfiguracji, a nie wyjątek', async () => {
    const { calls } = installFetch(() => jsonResponse({ items: [] }))

    const error = await apiError(createPocketBaseClient({ baseUrl: '' }).list('songs'))

    expect(error.kind).toBe('network')
    expect(error.retryable).toBe(false)
    expect(calls).toHaveLength(0)
  })

  it('koduje znaki specjalne w nazwie pliku w buildFileUrl', async () => {
    const { buildFileUrl } = await import('./client.js')
    expect(
      buildFileUrl('https://api.example.org/', 'pilgrimage_documents', 'doc1', 'plan marszu #1.pdf'),
    ).toBe('https://api.example.org/api/files/pilgrimage_documents/doc1/plan%20marszu%20%231.pdf')
  })

  it('logClientEvent wysyła POST z akcją i pielgrzymką, bez count/details od klienta', async () => {
    const { calls } = installFetch(() => jsonResponse({ logged: true }))
    const api = client()
    api.setToken('tok-admin-1')

    await api.logClientEvent({
      action: 'access_log.view',
      pilgrimageId: 'p1',
      count: 5,
      details: 'PII',
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url).toContain('/api/ordynariat/log-export')
    expect(calls[0]?.url).not.toContain('?')
    expect(calls[0]?.headers.Authorization).toBe('tok-admin-1')
    expect(calls[0]?.body).toEqual({ action: 'access_log.view', pilgrimage: 'p1' })
  })

  it('wywołuje onUnauthorized po 403/404 gdy token JWT wygasł, a nie dla ważnego tokenu', async () => {
    const onUnauthorized = vi.fn()
    const expiredToken = fakeJwt({ id: 'u1', exp: Math.floor(Date.now() / 1000) - 120 })
    const validToken = fakeJwt({ id: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })

    installFetch(() => pbError(404))
    const expiredApi = client({ onUnauthorized })
    expiredApi.setToken(expiredToken)
    await expect(expiredApi.view('users', 'u1')).rejects.toThrow()
    expect(onUnauthorized).toHaveBeenCalledTimes(1)

    onUnauthorized.mockClear()
    installFetch(() => pbError(403))
    const validApi = client({ onUnauthorized })
    validApi.setToken(validToken)
    await expect(validApi.view('users', 'u1')).rejects.toThrow()
    expect(onUnauthorized).not.toHaveBeenCalled()
  })
})

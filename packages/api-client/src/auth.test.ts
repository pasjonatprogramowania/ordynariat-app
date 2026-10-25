import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import { AuthRepository } from './repositories.js'
import { fakeJwt, installFetch, jsonResponse, pbError } from './testing.js'

const BASE = 'http://pb.test'

const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AuthRepository', () => {
  it('żądanie kodu zwraca identyfikator bez kodu', async () => {
    const { calls } = installFetch(() => jsonResponse({ otpId: 'otp-1' }))

    const result = await new AuthRepository(client()).requestOtp({ email: 'jan@example.com' })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data).toEqual({ otpId: 'otp-1' })
      expect(JSON.stringify(result.data)).not.toContain('code')
    }
    expect(calls[0]?.url).toContain('/api/collections/users/request-otp')
  })

  it('nie enumeruje kont - odpowiedź ma ten sam kształt', async () => {
    installFetch(() => jsonResponse({ otpId: 'otp-1' }))
    const repo = new AuthRepository(client())

    const istniejacy = await repo.requestOtp({ email: 'jan@example.com' })
    const nieistniejacy = await repo.requestOtp({ email: 'nikt@example.com' })

    expect(istniejacy.ok).toBe(nieistniejacy.ok)
    if (istniejacy.ok && nieistniejacy.ok) {
      expect(Object.keys(istniejacy.data)).toEqual(Object.keys(nieistniejacy.data))
    }
  })

  it('logowanie kodem mapuje rekord użytkownika i wylicza wygaśnięcie sesji', async () => {
    installFetch(() =>
      jsonResponse({
        token: fakeJwt({ id: 'usr1', role: 'user', exp: 1893456000 }),
        record: {
          id: 'usr1',
          email: 'jan@example.com',
          role: 'user',
          consent_marketing: false,
        },
      }),
    )

    const result = await new AuthRepository(client()).verifyOtp({ otpId: 'otp-1', code: '123456' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.user.email).toBe('jan@example.com')
    expect(result.data.user.consentMarketing).toBe(false)
    expect(result.data.expiresAt).toBe(new Date(1893456000 * 1000).toISOString())
  })

  it('odrzuca odpowiedź z niepoprawnym rekordem użytkownika', async () => {
    installFetch(() => jsonResponse({ token: 'token-123', record: { id: 'usr1' } }))

    const result = await new AuthRepository(client()).authWithOtp({
      otpId: 'otp-1',
      password: '123456',
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('validation')
    }
  })

  it('błąd serwera przy logowaniu nie jest wyjątkiem', async () => {
    installFetch(() => pbError(400))

    const result = await new AuthRepository(client()).authWithOtp({
      otpId: 'otp-1',
      password: '000000',
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('validation')
      expect(result.error.status).toBe(400)
    }
  })
})

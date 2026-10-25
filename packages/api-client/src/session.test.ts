import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import { decodeJwtPayload, SessionStore, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from './session.js'
import { fakeJwt, installFetch, jsonResponse } from './testing.js'

const BASE = 'http://pb.test'

const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })

/** Rekord użytkownika w modelu DOMENOWYM (camelCase) - tak trzymamy go w localStorage. */
const user = {
  id: 'usr1',
  email: 'jan@example.com',
  name: 'Jan Kowalski',
  role: 'admin' as const,
  consentMarketing: false,
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('decodeJwtPayload', () => {
  it('odczytuje id i rolę z payloadu JWT', () => {
    const token = fakeJwt({ id: 'usr1', role: 'admin', exp: 1893456000 })

    expect(decodeJwtPayload(token)).toEqual({ id: 'usr1', role: 'admin', exp: 1893456000 })
  })

  it('zwraca null dla tokenu, który nie jest JWT', () => {
    expect(decodeJwtPayload('nie-token')).toBeNull()
    expect(decodeJwtPayload('a.b.c')).toBeNull()
  })
})

describe('SessionStore', () => {
  it('zapisuje token w localStorage pod kluczem ordynariat:token', () => {
    const session = new SessionStore(client())

    session.setSession('token-123', { ...user, role: 'user' })

    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBe('token-123')
    expect(JSON.parse(localStorage.getItem(USER_STORAGE_KEY) ?? '{}')).toMatchObject({ id: 'usr1' })
  })

  it('odtwarza sesję po odświeżeniu strony', () => {
    const session = new SessionStore(client())
    session.setSession('token-123', { ...user, role: 'user' })

    const restored = new SessionStore(client()).restore()

    expect(restored.token).toBe('token-123')
    expect(restored.user?.email).toBe('jan@example.com')
    expect(restored.user?.role).toBe('user')
  })

  it('odrzuca uszkodzony wpis użytkownika zamiast wywalać aplikację', () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'token-123')
    localStorage.setItem(USER_STORAGE_KEY, '{"id":"usr1"}')

    const restored = new SessionStore(client()).restore()

    expect(restored.token).toBe('token-123')
    expect(restored.user).toBeNull()
  })

  it('czyści token i użytkownika przy wylogowaniu', () => {
    const session = new SessionStore(client())
    session.setSession('token-123', { ...user, role: 'user' })

    session.clear()

    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(USER_STORAGE_KEY)).toBeNull()
    expect(session.isAuthenticated).toBe(false)
  })

  it('czytuje identyfikator i rolę z JWT payload', () => {
    const session = new SessionStore(client())
    session.setToken(fakeJwt({ id: 'usr1', role: 'admin' }))

    expect(session.userId).toBe('usr1')
    expect(session.isAdmin).toBe(true)
  })

  it('odświeża rekord użytkownika z API', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'usr1', email: 'jan@example.com', role: 'admin', consent_marketing: true }),
    )
    const session = new SessionStore(client())
    session.setToken(fakeJwt({ id: 'usr1', role: 'user' }))

    const result = await session.refreshUser()

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.role).toBe('admin')
      expect(result.data.consentMarketing).toBe(true)
    }
    expect(calls[0]?.url).toContain('/api/collections/users/records/usr1')
    expect(session.user?.role).toBe('admin')
  })

  it('nie odświeża użytkownika bez tokenu', async () => {
    const session = new SessionStore(client())

    const result = await session.refreshUser()

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('unauthorized')
    }
  })
})

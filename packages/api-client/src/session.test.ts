import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import {
  decodeJwtPayload,
  isTokenExpired,
  SessionStore,
  sessionTokenKey,
  sessionUserKey,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
} from './session.js'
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
  it('zapisuje token w localStorage pod kluczem aplikacji pielgrzyma', () => {
    const session = new SessionStore(client())

    session.setSession('token-123', { ...user, role: 'user' })

    expect(localStorage.getItem(sessionTokenKey('web'))).toBe('token-123')
    expect(JSON.parse(localStorage.getItem(sessionUserKey('web')) ?? '{}')).toMatchObject({ id: 'usr1' })
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull()
  })

  it('odtwarza sesję po odświeżeniu strony', () => {
    const session = new SessionStore(client())
    session.setSession('token-123', { ...user, role: 'user' })

    const restored = new SessionStore(client()).restore()

    expect(restored.token).toBe('token-123')
    expect(restored.user?.email).toBe('jan@example.com')
    expect(restored.user?.role).toBe('user')
  })

  it('odtwarza sesję opiekuna grupy (rola opiekun)', () => {
    const session = new SessionStore(client())
    session.setSession('token-guardian', {
      ...user,
      role: 'opiekun',
      guardianGroup: 'grp-1',
      assignedPilgrimage: 'pg-1',
    })

    const restored = new SessionStore(client()).restore()

    expect(restored.token).toBe('token-guardian')
    expect(restored.user?.role).toBe('opiekun')
    expect(restored.user?.guardianGroup).toBe('grp-1')
  })

  it('odrzuca uszkodzony wpis użytkownika zamiast wywalać aplikację', () => {
    localStorage.setItem(sessionTokenKey('web'), 'token-123')
    localStorage.setItem(sessionUserKey('web'), '{"id":"usr1"}')

    const restored = new SessionStore(client()).restore()

    expect(restored.token).toBe('token-123')
    expect(restored.user).toBeNull()
  })

  it('czyści token i użytkownika przy wylogowaniu', () => {
    const session = new SessionStore(client())
    session.setSession('token-123', { ...user, role: 'user' })

    session.clear()

    expect(localStorage.getItem(sessionTokenKey('web'))).toBeNull()
    expect(localStorage.getItem(sessionUserKey('web'))).toBeNull()
    expect(session.isAuthenticated).toBe(false)
  })

  it('izoluje sesję pielgrzyma i panelu organizatora', () => {
    const web = new SessionStore(client(), { namespace: 'web' })
    const admin = new SessionStore(client(), { namespace: 'admin' })
    web.setSession('web-token', { ...user, role: 'user' })
    admin.setSession('admin-token', { ...user, role: 'admin' })

    expect(web.token).toBe('web-token')
    expect(admin.token).toBe('admin-token')
    expect(web.user?.role).toBe('user')
    expect(admin.user?.role).toBe('admin')

    admin.clear()

    expect(admin.token).toBe('')
    expect(web.token).toBe('web-token')
    expect(web.user?.email).toBe('jan@example.com')
  })

  it('migruje stary token pielgrzyma do klucza web', () => {
    const token = fakeJwt({ id: 'usr1', role: 'user' })
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ ...user, role: 'user' }))

    const session = new SessionStore(client(), { namespace: 'web' })

    expect(session.token).toBe(token)
    expect(session.user?.role).toBe('user')
    expect(localStorage.getItem(sessionTokenKey('web'))).toBe(token)
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull()
  })

  it('nie zabiera tokenu pielgrzyma do panelu organizatora', () => {
    const token = fakeJwt({ id: 'usr1', role: 'user' })
    localStorage.setItem(TOKEN_STORAGE_KEY, token)

    const admin = new SessionStore(client(), { namespace: 'admin' })

    expect(admin.token).toBe('')
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBe(token)
  })

  it('migruje stary token organizatora do klucza admin', () => {
    const token = fakeJwt({ id: 'usr1', role: 'admin' })
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user))

    const admin = new SessionStore(client(), { namespace: 'admin' })

    expect(admin.token).toBe(token)
    expect(admin.user?.role).toBe('admin')
    expect(localStorage.getItem(sessionTokenKey('admin'))).toBe(token)
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull()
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

  it('isTokenExpired wykrywa przeterminowany token JWT i przepuszcza ważny lub bez exp', () => {
    const now = 1_700_000_000_000
    const expired = fakeJwt({ id: 'u1', exp: Math.floor(now / 1000) - 60 })
    const valid = fakeJwt({ id: 'u1', exp: Math.floor(now / 1000) + 3600 })
    const noExp = fakeJwt({ id: 'u1' })

    expect(isTokenExpired(expired, now)).toBe(true)
    expect(isTokenExpired(valid, now)).toBe(false)
    expect(isTokenExpired(noExp, now)).toBe(false)
  })
})

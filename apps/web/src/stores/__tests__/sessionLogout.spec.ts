/**
 * Wylogowanie musi być trwałe: lotne odpowiedzi API (refresh/verify/refreshUser
 * w locie) nie mogą wskrzesić sesji po `logout()` - inaczej PWA po restarcie
 * czyta świeży token z localStorage i "trzyma zalogowanie" (zgłoszenie).
 */
import { sessionTokenKey, sessionUserKey } from '@ordynariat/api-client'
import { pendingOtpKey } from '@ordynariat/shared'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore, sessionClient } from '../session'

const TOKEN_KEY = sessionTokenKey('web')
const USER_KEY = sessionUserKey('web')
const OTP_KEY = pendingOtpKey('web')

const storedUser = {
  id: 'usr1',
  email: 'jan@example.com',
  role: 'user',
  consentMarketing: false,
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

/** Odroczona odpowiedź fetch - symuluje wolną sieć (refresh w locie). */
const deferredResponse = (): { promise: Promise<Response>; resolve: (r: Response) => void } => {
  let resolve!: (r: Response) => void
  const promise = new Promise<Response>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const fetchMock = vi.fn()

/** Zalogowany stan w localStorage - tak PWA budzi się po restarcie. */
const seedLoggedIn = (): void => {
  localStorage.setItem(TOKEN_KEY, 'token-old')
  localStorage.setItem(USER_KEY, JSON.stringify(storedUser))
}

beforeEach(() => {
  localStorage.clear()
  sessionClient.setToken('')
  setActivePinia(createPinia())
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('session: wylogowanie jest trwałe', () => {
  it('store przekazuje token z localStorage do klienta HTTP przed pierwszym żądaniem', () => {
    seedLoggedIn()
    useSessionStore()
    expect(sessionClient.authToken).toBe('token-old')
  })

  it('logout → restart (nowa Pinia + restore) → niezalogowany, klucze puste', async () => {
    seedLoggedIn()
    const session = useSessionStore()
    session.restore()
    expect(session.isAuthenticated).toBe(true)

    session.logout()
    await Promise.resolve()

    // Symulacja zamknięcia i ponownego otwarcia PWA: świeży store czyta storage.
    setActivePinia(createPinia())
    const reopened = useSessionStore()
    reopened.restore()

    expect(reopened.isAuthenticated).toBe(false)
    expect(reopened.user).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
    expect(localStorage.getItem(OTP_KEY)).toBeNull()
  })

  it('refresh w locie + logout → spóźniona odpowiedź nie wskrzesza sesji', async () => {
    seedLoggedIn()
    const session = useSessionStore()
    session.restore()
    const gate = deferredResponse()
    fetchMock.mockReturnValueOnce(gate.promise)

    const refreshPromise = session.refresh()
    session.logout()
    gate.resolve(jsonResponse({ token: 'token-fresh', record: storedUser }))
    await refreshPromise
    await Promise.resolve()

    expect(session.isAuthenticated).toBe(false)
    expect(session.user).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
  })

  it('verifyOtp w locie + logout → spóźniona odpowiedź nie loguje', async () => {
    seedLoggedIn()
    localStorage.setItem(
      OTP_KEY,
      JSON.stringify({
        email: 'jan@example.com',
        otpId: 'otp-1',
        resendAvailableAt: 0,
        expiresAt: Date.now() + 15 * 60 * 1000,
      }),
    )
    const session = useSessionStore()
    session.restore()
    // Najpierw rozgrzewamy dynamiczne importy, żeby żądanie wystartowało
    // w tym samym ticku (klik "Zatwierdź kod", potem szybkie Wyloguj).
    await session.loadRepos()
    const gate = deferredResponse()
    fetchMock.mockReturnValueOnce(gate.promise)

    const verifyPromise = session.verifyOtp('123456')
    // Czekamy, aż żądanie naprawdę wystartuje (dynamiczne importy po drodze),
    // i dopiero wtedy wylogowujemy - jak użytkownik klikający szybko Wyloguj.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    session.logout()
    gate.resolve(jsonResponse({ token: 'token-spozniony', record: storedUser }))
    await verifyPromise
    await Promise.resolve()

    expect(session.isAuthenticated).toBe(false)
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
  })

  it('refreshUser w locie + logout → spóźniona odpowiedź nie odtwarza usera', async () => {
    seedLoggedIn()
    const session = useSessionStore()
    session.restore()
    const gate = deferredResponse()
    fetchMock.mockReturnValueOnce(gate.promise)

    const refreshPromise = session.refreshUser()
    session.logout()
    gate.resolve(jsonResponse({ ...storedUser, name: 'Jan' }))
    await refreshPromise
    await Promise.resolve()

    expect(session.user).toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
  })
})

/**
 * Konta demo (development): żądanie kodu nie woła API, a kod 12345 wymienia
 * się na token przez `/api/ordynariat/demo-login`.
 */
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session'

// Pierwsze wywołanie `requestOtp` ładuje `@ordynariat/shared` dynamicznie. Na zimnym
// cache vitest kompiluje ten moduł w czasie pierwszego testu, co na Windows przekracza
// limit 5 s pojedynczego testu. Ładujemy go w `beforeAll` (limit hooka 10 s), żeby
// czas testu mierzył logikę, a nie kompilację modułu.
beforeAll(async () => {
  await import('@ordynariat/shared')
})

const demoRecord = {
  id: 'demo-user-1',
  email: 'demo@user.pl',
  name: '',
  phone: '',
  role: 'user',
  active_pilgrimage: null,
  consent_marketing: false,
  last_login_at: '',
  created: '2026-01-01 00:00:00Z',
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const fetchMock = vi.fn()

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubEnv('VITE_DEMO_ACCOUNTS', 'true')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('session: konta demo', () => {
  it('requestOtp dla adresu demo nie woła API i ustawia stan demo', async () => {
    const session = useSessionStore()

    const result = await session.requestOtp(' Demo@User.PL ')

    expect(result).toEqual({ ok: true, data: { otpId: 'demo' } })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(session.pendingEmail).toBe('demo@user.pl')
    expect(session.pendingOtpId).toBe('demo')
    expect(session.isDemoPending).toBe(true)
    expect(session.resendAvailableAt).toBeGreaterThan(Date.now())
  })

  it('verifyOtp z kodem 12345 loguje przez endpoint demo', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ token: 'demo-token', record: demoRecord }))
    const session = useSessionStore()
    await session.requestOtp('demo@user.pl')

    const result = await session.verifyOtp('12345')

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/ordynariat/demo-login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'demo@user.pl', code: '12345' })
    expect(session.isAuthenticated).toBe(true)
    expect(session.user?.email).toBe('demo@user.pl')
    expect(session.user?.role).toBe('user')
    expect(session.isDemoPending).toBe(false)
    expect(session.pendingOtpId).toBe('')
  })

  it('verifyOtp z błędnym kodem demo nie woła API', async () => {
    const session = useSessionStore()
    await session.requestOtp('demo@admin.pl')

    const result = await session.verifyOtp('12346')

    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(session.isAuthenticated).toBe(false)
    expect(session.isDemoPending).toBe(true)
  })

  it('błąd endpointu demo zwraca Result z komunikatem', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: 'Nieprawidłowe konto lub kod demo.' }, 400))
    const session = useSessionStore()
    await session.requestOtp('demo@user.pl')

    const result = await session.verifyOtp('12345')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message.length).toBeGreaterThan(0)
    expect(session.isAuthenticated).toBe(false)
  })

  it('zwykły adres nadal korzysta z normalnego żądania OTP', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ otpId: 'otp-real' }))
    const session = useSessionStore()

    const result = await session.requestOtp('pielgrzym@example.com')

    expect(result).toEqual({ ok: true, data: { otpId: 'otp-real' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/collections/users/request-otp')
    expect(session.pendingOtpId).toBe('otp-real')
    expect(session.isDemoPending).toBe(false)
  })

  it('bez VITE_DEMO_ACCOUNTS adres demo idzie normalną ścieżką', async () => {
    vi.stubEnv('VITE_DEMO_ACCOUNTS', 'false')
    fetchMock.mockResolvedValue(jsonResponse({ otpId: 'otp-real' }))
    const session = useSessionStore()

    const result = await session.requestOtp('demo@user.pl')

    expect(result).toEqual({ ok: true, data: { otpId: 'otp-real' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(session.isDemoPending).toBe(false)
  })
})

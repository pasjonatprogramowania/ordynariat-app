/**
 * Konta demo w panelu organizatora: demo@admin.pl + kod 12345.
 */
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pendingOtpKey } from '@ordynariat/shared'
import { useAdminSessionStore } from '../adminSession'

const demoRecord = {
  id: 'demo-admin-1',
  email: 'demo@admin.pl',
  name: '',
  phone: '',
  role: 'admin',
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

describe('adminSession: konto demo organizatora', () => {
  it('requestOtp dla demo@admin.pl nie woła API i ustawia stan demo', async () => {
    const session = useAdminSessionStore()

    const result = await session.requestOtp(' Demo@Admin.PL ')

    expect(result).toEqual({ ok: true, data: { otpId: 'demo' } })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(session.pendingEmail).toBe('demo@admin.pl')
    expect(session.isDemoPending).toBe(true)
  })

  it('verifyOtp z kodem 12345 loguje jako administratora', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ token: 'demo-token', record: demoRecord }))
    const session = useAdminSessionStore()
    await session.requestOtp('demo@admin.pl')

    const result = await session.verifyOtp('12345')

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/ordynariat/demo-login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'demo@admin.pl', code: '12345' })
    expect(session.isAuthenticated).toBe(true)
    expect(session.isAdmin).toBe(true)
    expect(session.user?.email).toBe('demo@admin.pl')
    expect(localStorage.getItem(pendingOtpKey('admin'))).toBeNull()
  })

  it('błędny kod demo nie woła API', async () => {
    const session = useAdminSessionStore()
    await session.requestOtp('demo@admin.pl')

    const result = await session.verifyOtp('12346')

    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(session.isAuthenticated).toBe(false)
  })

  it('handoffToWeb zapisuje sesję web i kontekst pielgrzymki bez zmiany sesji panelu (ADR-0090)', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ token: 'demo-jwt', record: demoRecord }))
    const session = useAdminSessionStore()
    await session.requestOtp('demo@admin.pl')
    await session.verifyOtp('12345')

    session.handoffToWeb('pil-42')

    expect(localStorage.getItem('ordynariat:web:token')).toBe('demo-jwt')
    expect(JSON.parse(localStorage.getItem('ordynariat:web:user') ?? 'null')?.email).toBe('demo@admin.pl')
    expect(localStorage.getItem('ordynariat:pilgrimage')).toBe('pil-42')
  })
})

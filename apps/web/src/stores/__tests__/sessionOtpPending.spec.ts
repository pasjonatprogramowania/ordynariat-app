/**
 * Trwałość stanu oczekującego kodu OTP (T-10, A-06).
 *
 * Po restarcie WebView stan musi przeżyć w `localStorage`, ale wygasa po
 * 15 minutach - wtedy ekran kodu wraca na logowanie.
 */
import { pendingOtpKey } from '@ordynariat/shared'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session'

const KEY = pendingOtpKey('web')
const TTL_MS = 15 * 60 * 1000

const storedPending = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    email: 'a@example.com',
    otpId: 'otp-1',
    resendAvailableAt: Date.now() + 42_000,
    expiresAt: Date.now() + TTL_MS,
    ...overrides,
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

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllEnvs())

describe('session: oczekujący kod OTP', () => {
  it('odtwarza termin ponownej wysyłki po restarcie aplikacji', () => {
    const resendAvailableAt = Date.now() + 42_000
    localStorage.setItem(KEY, storedPending({ resendAvailableAt }))

    const session = useSessionStore()

    expect(session.pendingEmail).toBe('a@example.com')
    expect(session.pendingOtpId).toBe('otp-1')
    expect(session.resendAvailableAt).toBe(resendAvailableAt)
  })

  it('ignoruje wygasły wpis i usuwa go z localStorage', () => {
    localStorage.setItem(KEY, storedPending({ expiresAt: Date.now() - 1 }))

    const session = useSessionStore()

    expect(session.pendingEmail).toBe('')
    expect(session.pendingOtpId).toBe('')
    expect(session.resendAvailableAt).toBe(0)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('ignoruje uszkodzony zapis', () => {
    localStorage.setItem(KEY, '{"email":42}')

    const session = useSessionStore()

    expect(session.pendingEmail).toBe('')
    expect(session.pendingOtpId).toBe('')
    expect(session.resendAvailableAt).toBe(0)
  })

  it('czyści zapis po wylogowaniu', () => {
    localStorage.setItem(KEY, storedPending())
    const session = useSessionStore()

    session.logout()

    expect(session.pendingOtpId).toBe('')
    expect(session.resendAvailableAt).toBe(0)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('czyści zapis po udanym logowaniu demo', async () => {
    vi.stubEnv('VITE_DEMO_ACCOUNTS', 'true')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ token: 'demo-token', record: demoRecord })),
    )
    const session = useSessionStore()
    await session.requestOtp('demo@user.pl')
    expect(localStorage.getItem(KEY)).not.toBeNull()

    const result = await session.verifyOtp('12345')

    expect(result.ok).toBe(true)
    expect(localStorage.getItem(KEY)).toBeNull()
    vi.unstubAllGlobals()
  })
})

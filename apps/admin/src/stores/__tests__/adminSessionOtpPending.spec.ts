/**
 * A-06: panel organizatora przeżywa restart z oczekującym kodem OTP,
 * a wpis wygasa po 15 minutach.
 */
import { pendingOtpKey } from '@ordynariat/shared'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAdminSessionStore } from '../adminSession'

const KEY = pendingOtpKey('admin')
const TTL_MS = 15 * 60 * 1000

const storedPending = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    email: 'organizator@example.com',
    otpId: 'otp-admin',
    resendAvailableAt: Date.now() + 42_000,
    expiresAt: Date.now() + TTL_MS,
    ...overrides,
  })

beforeEach(() => setActivePinia(createPinia()))

describe('adminSession: oczekujący kod OTP', () => {
  it('odtwarza stan po restarcie panelu', () => {
    const resendAvailableAt = Date.now() + 42_000
    localStorage.setItem(KEY, storedPending({ resendAvailableAt }))

    const session = useAdminSessionStore()

    expect(session.pendingEmail).toBe('organizator@example.com')
    expect(session.pendingOtpId).toBe('otp-admin')
    expect(session.resendAvailableAt).toBe(resendAvailableAt)
  })

  it('usuwa wygasły wpis i nie pokazuje stanu', () => {
    localStorage.setItem(KEY, storedPending({ expiresAt: Date.now() - 1 }))

    const session = useAdminSessionStore()

    expect(session.pendingOtpId).toBe('')
    expect(session.pendingEmail).toBe('')
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('czyści wpis po wylogowaniu', () => {
    localStorage.setItem(KEY, storedPending())
    const session = useAdminSessionStore()

    session.logout()

    expect(session.pendingOtpId).toBe('')
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})

/**
 * Trwałość stanu oczekującego kodu OTP (T-10).
 *
 * Po odświeżeniu ekranu kodu licznik ponownej wysyłki nie może startować od
 * zera - inaczej użytkownik wyśle drugi kod i zgubi pierwszy.
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useSessionStore } from '../session'

const KEY = 'ordynariat:otp-pending'

beforeEach(() => setActivePinia(createPinia()))

describe('session: oczekujący kod OTP', () => {
  it('odtwarza termin ponownej wysyłki po odświeżeniu', () => {
    const resendAvailableAt = Date.now() + 42_000
    sessionStorage.setItem(KEY, JSON.stringify({ email: 'a@example.com', otpId: 'otp-1', resendAvailableAt }))

    const session = useSessionStore()

    expect(session.pendingEmail).toBe('a@example.com')
    expect(session.pendingOtpId).toBe('otp-1')
    expect(session.resendAvailableAt).toBe(resendAvailableAt)
  })

  it('ignoruje uszkodzony zapis', () => {
    sessionStorage.setItem(KEY, '{"email":42}')

    const session = useSessionStore()

    expect(session.pendingEmail).toBe('')
    expect(session.pendingOtpId).toBe('')
    expect(session.resendAvailableAt).toBe(0)
  })

  it('czyści zapis po wylogowaniu', () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ email: 'a@example.com', otpId: 'otp-1', resendAvailableAt: 1 }),
    )
    const session = useSessionStore()

    session.logout()

    expect(session.pendingOtpId).toBe('')
    expect(session.resendAvailableAt).toBe(0)
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })
})

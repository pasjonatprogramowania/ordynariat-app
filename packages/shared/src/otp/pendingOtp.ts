/**
 * Trwały stan oczekującego kodu OTP (A-06).
 *
 * W WebView Cordovy `sessionStorage` ginie razem z procesem, więc wpis trafia
 * do `localStorage` z TTL 15 minut. Samego kodu OTP nie zapisujemy nigdy -
 * wyłącznie `otpId`, adres e-mail i terminy.
 */
import { appStoragePrefix, OTP_TTL_MINUTES, type AppNamespace } from '../constants.js'

export interface PendingOtp {
  email: string
  otpId: string
  /** Moment (ms), od którego można poprosić o kolejny kod. */
  resendAvailableAt: number
  /** Moment (ms), po którym wpis jest nieaktualny. */
  expiresAt: number
}

/** Klucz per aplikacja - panel i pielgrzym dzielą origin APK (A-05). */
export const pendingOtpKey = (namespace: AppNamespace = 'web'): string =>
  `${appStoragePrefix(namespace)}:otp-pending`

/** Termin ważności wpisu liczony od teraz (serwer i tak waliduje kod). */
export const pendingOtpExpiresAt = (now: number = Date.now()): number => now + OTP_TTL_MINUTES * 60 * 1000

/** `localStorage` bywa niedostępny w trybie prywatnym - wtedy stan żyje w pamięci. */
export const browserLocalStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

const isPendingOtp = (value: unknown): value is PendingOtp => {
  if (typeof value !== 'object' || value === null) return false
  if (!('email' in value) || !('otpId' in value)) return false
  if (!('resendAvailableAt' in value) || !('expiresAt' in value)) return false
  return (
    typeof value.email === 'string' &&
    typeof value.otpId === 'string' &&
    typeof value.resendAvailableAt === 'number' &&
    typeof value.expiresAt === 'number'
  )
}

/** Odczyt wpisu; wygasły albo uszkodzony jest usuwany i zwracany jako `null`. */
export const readPendingOtp = (
  storage: Storage | null,
  namespace: AppNamespace = 'web',
  now: number = Date.now(),
): PendingOtp | null => {
  if (!storage) return null
  const key = pendingOtpKey(namespace)
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (!isPendingOtp(value)) return null
    if (now >= value.expiresAt) {
      storage.removeItem(key)
      return null
    }
    return value
  } catch {
    return null
  }
}

export const writePendingOtp = (
  storage: Storage | null,
  pending: PendingOtp | null,
  namespace: AppNamespace = 'web',
): void => {
  if (!storage) return
  try {
    if (pending === null) storage.removeItem(pendingOtpKey(namespace))
    else storage.setItem(pendingOtpKey(namespace), JSON.stringify(pending))
  } catch {
    /* tryb prywatny - stan zostaje tylko w pamięci */
  }
}

/**
 * Redakcja danych wrażliwych przed logowaniem (R-05).
 *
 * `redact` nie modyfikuje wejścia; działa rekurencyjnie do głębokości 5.
 * Lista kluczy jest eksportowaną stałą, żeby test mógł ją sprawdzić.
 */
import { maskEmail } from './maskEmail.js'

export const REDACTED_KEYS: readonly string[] = [
  'password',
  'passwordConfirm',
  'token',
  'otp',
  'otpId',
  'authorization',
  'cookie',
  'ip_hash',
]

export const REDACTED_VALUE = '[redacted]'
const MAX_DEPTH = 5
// Druga część domeny bez kropek: długi ciąg kropek nie może spowolnić logowania.
const EMAIL_LIKE = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/
const OTP_LIKE = /^\d{6}$/

const redactString = (value: string): string => {
  if (OTP_LIKE.test(value)) return REDACTED_VALUE
  if (EMAIL_LIKE.test(value)) return maskEmail(value)
  return value
}

export function redact<T>(value: T): unknown {
  return redactAt(value, 0)
}

function redactAt(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return REDACTED_VALUE
  if (typeof value === 'string') return redactString(value)
  if (value === null || value === undefined) return value
  if (Array.isArray(value)) return value.map((item) => redactAt(item, depth + 1))
  if (typeof value !== 'object') return value

  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.includes(key)) {
      result[key] = REDACTED_VALUE
    } else {
      result[key] = redactAt(item, depth + 1)
    }
  }
  return result
}

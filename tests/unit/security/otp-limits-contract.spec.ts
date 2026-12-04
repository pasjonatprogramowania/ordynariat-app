/**
 * ADR-0056: kontrakt limitów OTP. Stałe z `packages/shared`, domyślne wartości
 * hooków, migracja i dokumentacja muszą mówić to samo. Zmiana progu wymaga
 * nowego ADR i aktualizacji WSZYSTKICH miejsc naraz — inaczej ten test failuje.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  OTP_IP_REQUESTS_PER_WINDOW,
  OTP_IP_VERIFY_PER_WINDOW,
  OTP_IP_WINDOW_SECONDS,
  OTP_MAX_PER_HOUR,
  OTP_MAX_WAIT_SECONDS,
  OTP_RESEND_SECONDS,
} from '@ordynariat/shared'

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')

describe('limity OTP (ADR-0056)', () => {
  it('żadna blokada nie trwa dłużej niż 1 minuta', () => {
    expect(OTP_MAX_WAIT_SECONDS).toBe(60)
    expect(OTP_IP_WINDOW_SECONDS).toBeLessThanOrEqual(OTP_MAX_WAIT_SECONDS)
    expect(OTP_RESEND_SECONDS).toBeLessThanOrEqual(OTP_MAX_WAIT_SECONDS)
    // limit godzinowy per e-mail nie może blokować dłużej niż cooldown
    expect(OTP_MAX_PER_HOUR).toBeGreaterThanOrEqual(3600 / OTP_RESEND_SECONDS)
  })

  it('progi są hojne i zgodne z ADR', () => {
    expect(OTP_IP_REQUESTS_PER_WINDOW).toBe(100)
    expect(OTP_IP_VERIFY_PER_WINDOW).toBe(200)
    expect(OTP_MAX_PER_HOUR).toBe(60)
  })

  it('hook limitera IP ma te same domyślne wartości i okno', () => {
    const src = read('apps/api/hooks/settings.pb.js')
    expect(src).toContain(`intEnv('PB_RATE_OTP_PER_HOUR', ${OTP_IP_REQUESTS_PER_WINDOW})`)
    expect(src).toContain(`intEnv('PB_RATE_AUTH_OTP_PER_HOUR', ${OTP_IP_VERIFY_PER_WINDOW})`)
    expect(src).toContain(`const WINDOW_SECONDS = ${OTP_IP_WINDOW_SECONDS}`)
  })

  it('hook per e-mail ma ten sam limit godzinowy', () => {
    const src = read('apps/api/hooks/onRecordRequestOTPRequest.pb.js')
    expect(src).toContain(`getenv('OTP_MAX_PER_HOUR') || '${OTP_MAX_PER_HOUR}'`)
  })

  it('migracja ustawia te same progi', () => {
    const src = read('apps/api/migrations/1751008100_otp_rate_limits_raise.js')
    expect(src).toContain(`duration: ${OTP_IP_WINDOW_SECONDS}`)
    expect(src).toContain(`maxRequests: ${OTP_IP_REQUESTS_PER_WINDOW}`)
    expect(src).toContain(`maxRequests: ${OTP_IP_VERIFY_PER_WINDOW}`)
  })

  it('dokumentacja podaje progi i odsyła do ADR-0056', () => {
    const doc = read('docs/architecture/auth-kontrakt.md')
    expect(doc).toContain('ADR-0056')
    expect(doc).toContain(`${OTP_IP_REQUESTS_PER_WINDOW} żądań \`request-otp\``)
    expect(doc).toContain(`${OTP_IP_VERIFY_PER_WINDOW} żądań \`auth-with-otp\``)
  })
})

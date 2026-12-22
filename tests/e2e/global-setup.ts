/**
 * Globalny setup E2E: konto admina logujemy RAZ, zanim wystartują workery.
 *
 * Kilka specow panelu (`admin-*`, `drive-links`, `recordings`, `xss`) wywołuje
 * `apiLogin(E2E_ADMIN_EMAIL)` w `beforeAll` równolegle z różnych workerów.
 * Pierwsze `request-otp` blokuje kolejne na `OTP_COOLDOWN_SECONDS` (60 s na adres),
 * a ponowienia w `requestOtp` nie zawsze to przeczekają (CI: `request-otp` z HTTP 429).
 * Tutaj sesja powstaje jeden raz i trafia do cache w tmp, który `apiLogin`
 * odczytuje w każdym specu.
 *
 * Gdy logowanie nie uda się we wszystkich próbach, `globalSetup` rzuca błąd
 * z ostatnim powodem (bez e-maila, kodu OTP i tokenu), przerywając przebieg.
 */
import type { FullConfig } from '@playwright/test'
import { request } from '@playwright/test'
import { apiLogin } from './helpers/auth'

const ATTEMPTS = 2
/** Cooldown OTP na adres z zapasem (domyślnie 60 s w `onRecordRequestOTPRequest.pb.js`). */
const COOLDOWN_MS = 65_000

/** Pierwsza linia błędu bez e-maila, kodu OTP i tokenu — trafia do logu i raportu. */
const describeFailure = (error: unknown): string => {
  const line = String(error).split('\n')[0]?.trim() || 'nieznany błąd'
  return line
    .replace(/[A-Za-z0-9._%+*'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[e-mail]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [token]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[token]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token]')
    .replace(
      /(?<![A-Za-z0-9_-])((?:token|password|code|otp|kod|hasło)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
      '$1[ukryte]',
    )
    .replace(/\b\d{6}\b/g, '[kod]')
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  const email = process.env.E2E_ADMIN_EMAIL ?? ''
  if (!email) return

  const context = await request.newContext({ baseURL: config.projects[0]?.use.baseURL })
  const started = Date.now()
  let lastReason = 'nieznany błąd'
  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      try {
        await apiLogin(context, email)
        return
      } catch (error) {
        lastReason = describeFailure(error)
        process.stderr.write(
          `globalSetup: logowanie admina, próba ${attempt}/${ATTEMPTS} nieudana: ${lastReason}\n`,
        )
        // Cooldown liczy się od pierwszego request-otp, nie od końca nieudanej próby,
        // więc przed kolejnym podejściem czekamy, aż minie. To czekanie na limit, nie sen na flaky.
        const waitMs = COOLDOWN_MS - (Date.now() - started)
        if (attempt < ATTEMPTS && waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs))
        }
      }
    }
    throw new Error(
      `globalSetup: nie utworzono współdzielonej sesji admina po ${ATTEMPTS} próbach; ostatni powód: ${lastReason}`,
    )
  } finally {
    await context.dispose()
  }
}

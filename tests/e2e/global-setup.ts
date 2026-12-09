/**
 * Globalny setup E2E: konto admina logujemy RAZ, zanim wystartują workery.
 *
 * Kilka specow panelu (`admin-*`, `drive-links`, `recordings`, `xss`) wywołuje
 * `apiLogin(E2E_ADMIN_EMAIL)` w `beforeAll` równolegle z różnych workerów.
 * Pierwsze `request-otp` blokuje kolejne na `OTP_COOLDOWN_SECONDS` (60 s na adres),
 * a ponowienia w `requestOtp` nie zawsze to przeczekają (CI: `request-otp: limit`).
 * Tutaj sesja powstaje jeden raz i trafia do cache w tmp, który `apiLogin`
 * odczytuje w każdym specu.
 *
 * Gdy logowanie się nie uda, przebieg nie jest przerywany: specy spróbują same,
 * a ich błąd pozostaje widoczny w raporcie.
 */
import type { FullConfig } from '@playwright/test'
import { request } from '@playwright/test'
import { apiLogin } from './helpers/auth'

const ATTEMPTS = 2

export default async function globalSetup(config: FullConfig): Promise<void> {
  const email = process.env.E2E_ADMIN_EMAIL ?? ''
  if (!email) return

  const context = await request.newContext({ baseURL: config.projects[0]?.use.baseURL })
  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      try {
        await apiLogin(context, email)
        return
      } catch (error) {
        // Drugie podejście czeka na koniec cooldownu w `requestOtp` (ponowienia do ~60 s).
        process.stderr.write(
          `globalSetup: logowanie admina, próba ${attempt}/${ATTEMPTS} nieudana: ${String(error)}\n`,
        )
      }
    }
  } finally {
    await context.dispose()
  }
}

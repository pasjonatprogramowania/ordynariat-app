/**
 * Logowanie OTP w testach E2E (T-10).
 *
 * Kod pochodzi z endpointu testowego, który istnieje WYŁĄCZNIE poza
 * produkcją (`VITE_APP_ENV !== 'production'` + `E2E_TEST_HOOKS=1`).
 * Test negatywny (login-otp.spec.ts) dowodzi, że na produkcji zwraca 404.
 *
 * OTP ma limit jednego kodu na 60 s dla adresu (`OTP_COOLDOWN_SECONDS`),
 * dlatego scenariusze używają unikalnych adresów (`uniqueEmail`), a panel
 * organizatora loguje się raz przez API (`apiLogin`) zamiast w każdym teście.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

/** Unikalny adres testowy — omija limit wysyłki kodu na adres. */
export const uniqueEmail = (prefix = 'e2e'): string =>
  `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e5)}@example.com`

/** Sesja wystawiona przez `auth-with-otp` (do wstrzyknięcia w localStorage). */
export interface TestSession {
  token: string
  user: { id: string; email: string; role: string }
}

/**
 * Pełny przepływ: e-mail → kod → widok po zalogowaniu.
 * Wysyłka OTP jest asynchroniczna, a pojedyncze zgłoszenie bywa gubione
 * (flaky CI) — brak kodu po pierwszym wysłaniu kończy się JEDNYM ponowieniem
 * (nowy adres za każdym razem omija też cooldown 60 s).
 */
export const loginAs = async (page: Page, email: string): Promise<void> => {
  // Kod OTP bywa spóźniony (#445): poll czeka do 60 s, fallback kolejne 60 s.
  // Budżet ustawiamy tutaj, żeby objął każdego wołającego, a nie tylko specy.
  test.setTimeout(180_000)
  await page.goto('/logowanie')
  const emailInput = page.getByTestId('login-email-input')
  await expect(emailInput).toBeVisible()
  await emailInput.fill(email)
  await page.getByTestId('login-submit').click()

  const codeInput = page.getByTestId('otp-code-input')
  let code: string | null = null
  try {
    code = await readLastOtp(page, email)
  } catch {
    // UI mógł już przejść do kroku kodu, więc ponawiamy od świeżej strony:
    // nowy adres = nowy kod i brak czekania na pole e-mail, którego już nie ma.
    const retryEmail = uniqueEmail('e2e-signup-retry')
    await page.goto('/logowanie')
    await emailInput.fill(retryEmail)
    await page.getByTestId('login-submit').click()
    code = await readLastOtp(page, retryEmail)
  }
  await expect(codeInput).toBeVisible()
  await codeInput.fill(code)
  await page.getByTestId('otp-verify').click()
  await expect(page).toHaveURL(/plan/)
}

/** Kod z ostatniej wiadomości atrapy mailera (tylko środowiska testowe). */
export const readLastOtp = async (page: Page, email: string): Promise<string> =>
  fetchLastOtp(page.request, email)

/** Wariant dla testów logujących się przez API (bez UI). */
const fetchLastOtp = async (request: APIRequestContext, email: string): Promise<string> => {
  // Wysyłka OTP jest asynchroniczna: kod w skrzynce atrapy pojawia się chwilę
  // po odpowiedzi `request-otp` (pod obciążeniem CI nawet kilkanaście sekund).
  let body: { code?: unknown } = {}
  await expect
    .poll(
      async () => {
        const response = await request.get('/api/ordynariat/test/last-otp', { params: { email } })
        if (!response.ok()) return response.status()
        body = (await response.json()) as { code?: unknown }
        return typeof body.code === 'string' ? 'ok' : 'brak kodu'
      },
      {
        message: 'last-otp: kod OTP niedostępny przez 60 s (brak wysyłki albo błąd endpointu)',
        timeout: 60_000,
      },
    )
    .toBe('ok')
  return body.code as string
}

/**
 * Logowanie przez API: `request-otp` → `last-otp` → `auth-with-otp`.
 *
 * Scenariusze panelu potrzebują konta z rolą `admin`; logowanie przez UI
 * w każdym teście blokowałoby limit 60 s na adres.
 */
const sessionCachePath = (email: string): string =>
  join(tmpdir(), `ordynariat-e2e-session-${Buffer.from(email).toString('base64url')}.json`)

const readCachedSession = async (request: APIRequestContext, email: string): Promise<TestSession | null> => {
  try {
    const cached = JSON.parse(readFileSync(sessionCachePath(email), 'utf8')) as Partial<TestSession>
    if (!cached.token || !cached.user?.id) return null
    const probe = await request.get(`/api/collections/users/records/${encodeURIComponent(cached.user.id)}`, {
      headers: { Authorization: cached.token },
    })
    return probe.ok() ? (cached as TestSession) : null
  } catch {
    return null
  }
}

/**
 * Wydłuża timeout bieżącego testu tylko wtedy, gdy trwa test lub hook.
 * Poza testem (np. w `globalSetup`) `test.info()` rzuca — wtedy nic nie robimy.
 * Wywołanie `test.setTimeout` jest poza `try`, żeby nie połykać jego błędów.
 */
const extendTestTimeout = (ms: number): void => {
  try {
    test.info()
  } catch {
    return
  }
  test.setTimeout(ms)
}

export const apiLogin = async (request: APIRequestContext, email: string): Promise<TestSession> => {
  // Poll OTP ma budżet 60 s, a domyślny timeout testu to 30 s — podnieś go, żeby
  // wolna dostawa kodu nie kończyła testu przed końcem pollu.
  extendTestTimeout(180_000)
  const cached = await readCachedSession(request, email)
  if (cached) return cached

  const otpResponse = await requestOtp(request, email)
  const { otpId } = (await otpResponse.json()) as { otpId: string }
  const code = await fetchLastOtp(request, email)

  const authResponse = await request.post('/api/collections/users/auth-with-otp', {
    data: { otpId, password: code },
  })
  expect(authResponse.ok(), 'auth-with-otp').toBe(true)
  const { token, record } = (await authResponse.json()) as {
    token: string
    record: { id: string; email: string; role: string }
  }
  const session: TestSession = { token, user: { id: record.id, email: record.email, role: record.role } }
  try {
    writeFileSync(sessionCachePath(email), JSON.stringify(session), 'utf8')
  } catch {
    // Bez cache każdy spec zaloguje się sam (wyścig z cooldownem). Błąd fs zawiera ścieżkę
    // z zakodowanym e-mailem, dlatego wypisujemy tylko fakt, bez szczegółów.
    process.stderr.write('apiLogin: nie zapisano cache sesji, specy zalogują się same\n')
  }
  return session
}

/**
 * `request-otp` z tolerancją limitów: cooldown `OTP_COOLDOWN_SECONDS` (domyślnie 60 s na adres,
 * hook `onRecordRequestOTPRequest.pb.js`) zwraca 429. Limit IP `*:requestOTP` (100 / 60 s,
 * `settings.pb.js`) jest w CI wyłączony przez `PB_RATE_LIMITS_DISABLED=1`.
 * Ponawiamy co najmniej co 5 s, łącznie około minuty.
 */
const requestOtp = async (request: APIRequestContext, email: string) => {
  let status = 0
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const response = await request.post('/api/collections/users/request-otp', { data: { email } })
    if (response.ok()) return response
    status = response.status()
    if (status !== 429) break
    const retryAfter = Number(response.headers()['retry-after'] ?? 0)
    await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfter * 1000, 5000)))
  }
  throw new Error(`request-otp: kod nie został wysłany (HTTP ${status})`)
}

/** Odtwarza sesję w przeglądarce (klucze `SessionStore`, bez ponownego OTP). */
export const restoreSession = async (page: Page, session: TestSession): Promise<void> => {
  await page.addInitScript(
    ([token, user]) => {
      localStorage.setItem('ordynariat:admin:token', token)
      localStorage.setItem('ordynariat:admin:user', user)
    },
    [session.token, JSON.stringify(session.user)] as const,
  )
}

/** Identyfikator pielgrzymki po slugu (trasa panelu wymaga `:id`, nie slugu). */
export const findPilgrimageId = async (request: APIRequestContext, slug: string): Promise<string> => {
  // Publiczny endpoint zapisu (PR-01) działa też bez sesji, więc ten sam
  // helper obsługuje testy gościa i panelu.
  const response = await request.get('/api/ordynariat/pilgrimages/public')
  expect(response.ok(), 'publiczne pielgrzymki').toBe(true)
  const body = (await response.json()) as { items?: Array<{ id?: unknown; slug?: unknown }> }
  const id = body.items?.find((item) => item.slug === slug)?.id
  expect(typeof id, `pielgrzymka o slugu ${slug}`).toBe('string')
  return id as string
}

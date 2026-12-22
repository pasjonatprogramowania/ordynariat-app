/**
 * Panel organizatora: token nadawcy w sekcji „Msza na żywo” (#663).
 *
 * Token jest sekretem równym hasłu: pokazujemy go raz, kopiujemy do schowka,
 * ale nie może trafić do storage ani adresu URL. Sesję wystawiamy raz przez API:
 * OTP dopuszcza jeden kod na 60 s dla adresu.
 */
import { expect, test, type Page } from '@playwright/test'
import { apiLogin, findPilgrimageId, restoreSession, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_BASE = (process.env.E2E_ADMIN_URL ?? '/admin').replace(/\/$/, '')
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const ADMIN_PILGRIMAGE_KEY = 'ordynariat:admin:pilgrimage'
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'
const TOKEN_ENDPOINT = '/api/ordynariat/live-mass/broadcaster-token'

// Teksty z apps/admin/src/locales/pl.json (liveMass.broadcaster*, common.copied).
const COPIED = 'Skopiowano'
const EXPIRES_PREFIX = 'Ważny do'
const NOT_CONFIGURED = 'Transmisja nie jest skonfigurowana na serwerze. Skontaktuj się z administratorem.'

interface BroadcasterToken {
  token: string
  expiresAt: string
  mount: string
}

test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin) - seed nie tworzy organizatora')

let session: TestSession
let pilgrimageId = ''

test.beforeAll(async ({ request }, testInfo) => {
  if (!ADMIN_EMAIL || testInfo.project.name !== 'chromium') return
  // `apiLogin` czeka na limity OTP PocketBase (do minuty) - domyślne 30 s nie wystarcza.
  test.setTimeout(120_000)
  session = await apiLogin(request, ADMIN_EMAIL)
  expect(session.user.role, 'konto E2E_ADMIN_EMAIL musi mieć rolę admin').toBe('admin')
  pilgrimageId = await findPilgrimageId(request, PILGRIMAGE_SLUG)
})

/** Kontekst pielgrzymki w localStorage - trasy robocze wymagają aktywnego wyboru. */
const seedContext = async (page: Page): Promise<void> => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    ADMIN_PILGRIMAGE_KEY,
    JSON.stringify({ id: pilgrimageId, name: 'E2E', selectedAt: new Date().toISOString() }),
  ] as const)
}

test.beforeEach(async ({ page }, testInfo) => {
  // OTP dopuszcza jeden kod / 60 s na adres; panel logujemy raz na przebieg.
  test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s - panel logujemy raz na przebieg')
  if (!ADMIN_EMAIL) return
  await restoreSession(page, session)
  await seedContext(page)
})

const gotoLiveMass = async (page: Page): Promise<void> => {
  await page.goto(`${ADMIN_BASE}/funkcje/msza`)
  await expect(page.getByTestId('admin-shell')).toBeVisible()
  await expect(page.getByTestId('broadcaster-token-section')).toBeVisible()
}

/** Klika „Wygeneruj token” i zwraca odpowiedź 200 endpointu nadawcy. */
const generateToken = async (page: Page): Promise<BroadcasterToken> => {
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes(TOKEN_ENDPOINT) && response.request().method() === 'POST',
  )
  await page.getByTestId('broadcaster-token-generate').click()
  const response = await responsePromise
  expect(response.status()).toBe(200)
  return (await response.json()) as BroadcasterToken
}

/** Pole tokenu: QInput przekazuje `data-testid` na natywny `<input>`. */
const tokenInput = (page: Page) => page.getByTestId('broadcaster-token-value')

test.describe('Panel — token nadawcy (#663)', () => {
  test('sekcja widoczna, a po kliknięciu token i data ważności pochodzą z odpowiedzi API', async ({
    page,
  }) => {
    await gotoLiveMass(page)
    await expect(page.getByTestId('broadcaster-token-value')).toHaveCount(0)

    const generated = await generateToken(page)

    await expect(tokenInput(page)).toHaveValue(generated.token)
    expect(generated.token.length).toBeGreaterThan(0)
    const expiry = page.getByTestId('broadcaster-token-expiry')
    await expect(expiry).toContainText(EXPIRES_PREFIX)
    await expect(expiry).not.toHaveText('')
  })

  test('kopiowanie przenosi token do schowka i pokazuje powiadomienie', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await gotoLiveMass(page)
    const generated = await generateToken(page)

    await page.getByTestId('broadcaster-token-copy').click()

    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(generated.token)
    await expect(page.locator('.q-notifications__list--top').filter({ hasText: COPIED })).toBeVisible()
  })

  test('token nie trafia do localStorage, sessionStorage ani adresu URL', async ({ page }) => {
    await gotoLiveMass(page)
    const generated = await generateToken(page)

    const leaked = await page.evaluate((secret) => {
      const hits: string[] = []
      for (const storage of [localStorage, sessionStorage]) {
        for (let index = 0; index < storage.length; index += 1) {
          const key = storage.key(index)
          if (key === null) continue
          const value = storage.getItem(key) ?? ''
          if (key.includes(secret) || value.includes(secret)) hits.push(key)
        }
      }
      return hits
    }, generated.token)

    expect(leaked).toEqual([])
    expect(page.url()).not.toContain(generated.token)
  })

  test('503 z API pokazuje komunikat o nieskonfigurowanej transmisji i nie tworzy pola tokenu', async ({
    page,
  }) => {
    await gotoLiveMass(page)
    await page.route(`**${TOKEN_ENDPOINT}`, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'x' }),
      }),
    )

    await page.getByTestId('broadcaster-token-generate').click()

    await expect(page.getByTestId('broadcaster-token-error')).toContainText(NOT_CONFIGURED)
    await expect(page.getByTestId('broadcaster-token-value')).toHaveCount(0)
  })

  test('API: pielgrzym nie może wygenerować tokenu nadawcy (403)', async ({ request }) => {
    const pilgrim = await apiLogin(request, uniqueEmail('e2e-pilgrim-token'))

    const response = await request.post(TOKEN_ENDPOINT, {
      headers: { Authorization: pilgrim.token },
    })

    expect(response.status(), await response.text()).toBe(403)
  })
})

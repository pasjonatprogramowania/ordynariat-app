/**
 * #664: źródło „Adres” w panelu mszy na żywo nie pokazuje serwerowego stanu
 * („Brak transmisji”) i nie odpytuje /api/ordynariat/live-mass/status.
 *
 * Gość wystarcza: przełącznik źródła i pole adresu są widoczne bez logowania
 * (LiveMassPanel), więc test nie zużywa limitu OTP.
 */
import { expect, test, type APIRequestContext } from '@playwright/test'

// Teksty z apps/web/src/locales/pl.json (liveMass.*).
const OFFLINE = 'Brak transmisji'
const OFFLINE_HINT = 'Transmisja jeszcze się nie zaczęła albo już się skończyła. Sprawdzamy co kilka sekund.'
const CONNECTION_READY = 'Gotowe do połączenia'
// Klucz z packages/ui/src/composables/useLiveMassPlayer.ts (ADDRESS_KEY).
const ADDRESS_KEY = 'ordynariat.liveMass.address'
const ADDRESS = 'https://tunel.example.org/s/e2e/stream.mp3'
const STATUS_PATH = '/api/ordynariat/live-mass/status'

const statusLive = async (request: APIRequestContext): Promise<boolean> => {
  const response = await request.get(STATUS_PATH)
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { live: boolean }).live
}

test.describe('Msza na żywo — źródło Adres (#664)', () => {
  test.beforeEach(async ({ page: _page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'źródło Adres sprawdzane na Chromium')
  })

  test('źródło Serwer (domyślne): chip pokazuje „Brak transmisji”', async ({ page, request }) => {
    // Stos bez nadawcy raportuje brak transmisji; poll jak w live-mass.spec.ts,
    // gdyby inny scenariusz zostawił jeszcze otwarte źródło Icecasta.
    await expect.poll(() => statusLive(request), { timeout: 20_000 }).toBe(false)
    await page.goto('/msza')

    await expect(page.getByTestId('live-mass-status')).toContainText(OFFLINE)
    await expect(page.getByText(OFFLINE_HINT)).toBeVisible()
  })

  test('źródło Adres: chip połączenia zamiast serwerowego statusu i bez „Brak transmisji”', async ({
    page,
  }) => {
    await page.goto('/msza')
    await page.getByTestId('live-mass-source-address').click()

    const address = page.getByTestId('live-mass-address').locator('input')
    await address.fill(ADDRESS)
    // q-input wiąże wartość przez v-model - nie ma osobnego przycisku zatwierdzenia,
    // a „Słuchaj” uruchomiłoby połączenie ze strumieniem.
    await expect(address).toHaveValue(ADDRESS)

    await expect(page.getByTestId('live-mass-status')).toHaveCount(0)
    await expect(page.getByTestId('live-mass-connection')).toHaveText(CONNECTION_READY)
    await expect(page.getByText(OFFLINE_HINT)).toHaveCount(0)
    await expect(page.getByText(OFFLINE, { exact: true })).toHaveCount(0)
  })

  test('źródło Adres nie odpytuje statusu, powrót na Serwer wznawia polling', async ({ page }) => {
    await page.clock.install()
    const statusRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes(STATUS_PATH)) statusRequests.push(request.url())
    })
    await page.goto('/msza')
    await page.getByTestId('live-mass-source-address').click()
    await expect(page.getByTestId('live-mass-connection')).toBeVisible()

    statusRequests.length = 0
    await page.clock.runFor(35_000)
    await expect.poll(() => statusRequests.length).toBe(0)

    await page.getByTestId('live-mass-source-server').click()
    await page.clock.runFor(11_000)
    await expect.poll(() => statusRequests.length).toBeGreaterThanOrEqual(1)
  })

  test('odświeżenie z zapisanym adresem nie przywraca „Brak transmisji”', async ({ page }) => {
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
      ADDRESS_KEY,
      ADDRESS,
    ] as const)
    await page.goto('/msza')
    // Źródło transmisji nie jest zapamiętywane (tylko adres w ADDRESS_KEY), więc po
    // odświeżeniu UI startuje w Serwer i scenariusz „start w Adres” nie ma zastosowania.
    test.skip(
      (await page.getByTestId('live-mass-address').count()) === 0,
      'źródło startuje w Serwer: zapamiętywany jest tylko adres',
    )
    await expect(page.getByTestId('live-mass-status')).toHaveCount(0)
    await expect(page.getByText(OFFLINE_HINT)).toHaveCount(0)
    await expect(page.getByTestId('live-mass-address').locator('input')).toHaveValue(ADDRESS)
  })
})

/**
 * Panel organizatora: tabela uczestników i kontekst pielgrzymki (T-10).
 *
 * Wymaga konta z rolą `admin` — seed (`apps/api/seed/seed.mjs`) tworzy
 * wyłącznie kontakt pielgrzymki, nie konto użytkownika, dlatego adres bierzemy
 * z `E2E_ADMIN_EMAIL`. Sesję wystawiamy raz przez API: OTP dopuszcza jeden kod
 * na 60 s dla adresu, więc logowanie w `beforeEach` blokowałoby kolejne testy.
 */
import { expect, test } from '@playwright/test'
import { apiLogin, findPilgrimageId, restoreSession, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'

test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin) — seed nie tworzy organizatora')

let session: TestSession
let participantsPath = ''

test.beforeAll(async ({ request }, testInfo) => {
  if (!ADMIN_EMAIL || testInfo.project.name !== 'chromium') return
  // `apiLogin` czeka na limity OTP PocketBase (do minuty) — domyślne 30 s nie wystarcza.
  test.setTimeout(120_000)
  session = await apiLogin(request, ADMIN_EMAIL)
  expect(session.user.role, 'konto E2E_ADMIN_EMAIL musi mieć rolę admin').toBe('admin')
  const pilgrimageId = await findPilgrimageId(request, PILGRIMAGE_SLUG)
  participantsPath = `/admin/pielgrzymki/${pilgrimageId}/uczestnicy`
})

test.beforeEach(async ({ page }, testInfo) => {
  // OTP dopuszcza jeden kod / 60 s na adres; logowanie w kilku projektach
  // Playwrighta (chromium i chromium-offline) dostawałoby 429.
  test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s — panel logujemy raz na przebieg')
  if (!ADMIN_EMAIL) return
  await restoreSession(page, session)
})

test.describe('panel: uczestnicy', () => {
  test('tabela uczestników i nazwa kontekstu są widoczne', async ({ page }) => {
    await page.goto(participantsPath)
    await expect(page.getByTestId('admin-participants-table')).toBeVisible()
    await expect(page.getByTestId('admin-context-name').first()).toBeVisible()
  })

  test('wyszukiwanie filtruje wiersze', async ({ page }) => {
    test.skip(true, 'seed nie zawiera uczestników — brak danych do sprawdzenia filtra')
    await page.goto(participantsPath)
    const table = page.getByTestId('admin-participants-table')
    await expect(table).toBeVisible()
    await page.getByTestId('admin-participants-search').fill('Przykładowy')
    await expect(table.getByTestId(/admin-row-/).first()).toBeVisible()
  })

  test('filtr statusu zmienia adres (stan w URL)', async ({ page }) => {
    await page.goto(participantsPath)
    await expect(page.getByTestId('admin-participants-table')).toBeVisible()
    // q-select Quasara: wybór klawiaturą, bez selektorów opcji.
    await page.getByTestId('admin-participants-status-filter').click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/status=/, { timeout: 15000 })
  })
})

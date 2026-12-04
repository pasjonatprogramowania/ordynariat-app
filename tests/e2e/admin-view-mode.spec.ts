/**
 * Panel organizatora: globalny przełącznik trybu edycja/podgląd (issue #337, S5.1).
 *
 * Tryb jest osobny od sesji - przeżywa nawigację, odświeżenie i wylogowanie -
 * a nieznana wartość w storage wraca bezpiecznie do edycji. Sesję wystawiamy
 * raz przez API: OTP dopuszcza jeden kod na 60 s dla adresu.
 */
import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousViolations, scanPage } from './helpers/axe'
import { apiLogin, findPilgrimageId, restoreSession, type TestSession } from './helpers/auth'

const ADMIN_BASE = (process.env.E2E_ADMIN_URL ?? '/admin').replace(/\/$/, '')
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const ADMIN_VIEW_MODE_KEY = 'ordynariat:admin:viewMode'
const ADMIN_PILGRIMAGE_KEY = 'ordynariat:admin:pilgrimage'
const ADMIN_PREFS_KEY = 'ordynariat-admin:prefs'
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'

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
  // OTP dopuszcza jeden kod / 60 s na adres; logowanie w kilku projektach
  // Playwrighta (chromium i chromium-offline) dostawałoby 429.
  test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s - panel logujemy raz na przebieg')
  if (!ADMIN_EMAIL) return
  await restoreSession(page, session)
  await seedContext(page)
})

const planPath = `${ADMIN_BASE}/plan`

const gotoPlan = async (page: Page): Promise<void> => {
  await page.goto(planPath)
  await expect(page.getByTestId('admin-shell')).toBeVisible()
  await expect(page.getByTestId('admin-view-mode-toggle')).toBeVisible()
}

/** Stan przełącznika: wybrany przycisk `aria-pressed="true"`, drugi `"false"`. */
const expectMode = async (page: Page, mode: 'edit' | 'preview'): Promise<void> => {
  const other = mode === 'edit' ? 'preview' : 'edit'
  await expect(page.getByTestId(`admin-view-mode-${mode}`)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId(`admin-view-mode-${other}`)).toHaveAttribute('aria-pressed', 'false')
}

const setPreview = async (page: Page): Promise<void> => {
  await page.getByTestId('admin-view-mode-preview').click()
  await expectMode(page, 'preview')
}

test.describe('panel: tryb widoku (edycja/podgląd)', () => {
  test('/plan: podgląd ukrywa publikację i dodawanie wydarzenia', async ({ page }) => {
    await gotoPlan(page)
    await expectMode(page, 'edit')
    await expect(page.getByTestId('admin-plan-publish')).toBeVisible()

    await setPreview(page)

    await expect(page.getByTestId('admin-plan-publish')).toBeHidden()
    await expect(page.getByTestId('admin-plan-add-event')).toBeHidden()
  })

  test('/piesni: tryb podglądu przeżywa nawigację bez przełączania', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)

    await page.getByTestId('admin-nav-piesni').click()
    await expect(page).toHaveURL(/\/piesni$/)
    await expectMode(page, 'preview')
    await expect(page.getByTestId('admin-songs-import-open')).toBeHidden()
    await expect(page.getByTestId('admin-songs-list')).toBeHidden()
  })

  test('/pielgrzymki/:id/uczestnicy: panel uczestników zostaje edytowalny w podglądzie', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)

    await page.getByTestId('admin-nav-uczestnicy').click()
    await expect(page).toHaveURL(/\/pielgrzymki\/[^/]+\/uczestnicy$/)
    await expectMode(page, 'preview')
    await expect(page.getByTestId('admin-participants-add')).toBeVisible()
    await expect(page.getByTestId('admin-export-open')).toBeVisible()
  })

  test('/aktualnosci: tryb podglądu przeżywa nawigację', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)

    await page.getByTestId('admin-nav-aktualnosci').click()
    await expect(page).toHaveURL(/\/aktualnosci$/)
    await expectMode(page, 'preview')
    await expect(page.getByTestId('admin-news-create')).toBeHidden()
    await expect(page.getByTestId('admin-news-import-open')).toBeHidden()
    await expect(page.getByTestId('admin-news-list')).toBeHidden()
  })

  test('odświeżenie strony zachowuje podgląd', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)

    await page.reload()
    await expect(page.getByTestId('admin-shell')).toBeVisible()
    await expectMode(page, 'preview')
  })

  test('wylogowanie i ponowne logowanie zachowuje podgląd', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)

    await page.getByTestId('admin-logout').click()
    await expect(page).toHaveURL(/\/admin\/logowanie/)

    await restoreSession(page, session)
    await seedContext(page)
    await gotoPlan(page)

    await expectMode(page, 'preview')
    expect(await page.evaluate((key) => localStorage.getItem(key), ADMIN_VIEW_MODE_KEY)).toBe('preview')
  })

  test('uszkodzona wartość w storage wraca bezpiecznie do edycji', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)
    await page.evaluate((key) => localStorage.setItem(key, 'uszkodzone'), ADMIN_VIEW_MODE_KEY)

    await page.reload()
    await expect(page.getByTestId('admin-shell')).toBeVisible()
    await expectMode(page, 'edit')
    await expect(page.getByTestId('admin-plan-publish')).toBeVisible()
  })

  test('powrót do edycji przywraca akcje i przeżywa odświeżenie', async ({ page }) => {
    await gotoPlan(page)
    await setPreview(page)
    await expect(page.getByTestId('admin-plan-publish')).toBeHidden()

    await page.getByTestId('admin-view-mode-edit').click()
    await expectMode(page, 'edit')
    await expect(page.getByTestId('admin-plan-publish')).toBeVisible()

    await page.reload()
    await expect(page.getByTestId('admin-shell')).toBeVisible()
    await expectMode(page, 'edit')
    await expect(page.getByTestId('admin-plan-publish')).toBeVisible()
  })

  test('druga karta przejmuje zmianę trybu przez zdarzenie storage', async ({ page, context }) => {
    await gotoPlan(page)
    await expectMode(page, 'edit')

    const secondPage = await context.newPage()
    await secondPage.goto(planPath)
    await expect(secondPage.getByTestId('admin-view-mode-toggle')).toBeVisible()
    await expectMode(secondPage, 'edit')

    await setPreview(page)
    await expect(secondPage.getByTestId('admin-view-mode-preview')).toHaveAttribute('aria-pressed', 'true')
    await secondPage.close()
  })

  for (const theme of ['light', 'dark'] as const) {
    test(`axe /plan w podglądzie [${theme}]: brak naruszeń serious/critical`, async ({ page }) => {
      await gotoPlan(page)
      await setPreview(page)
      await expect(page.getByTestId('admin-plan-publish')).toBeHidden()

      const results = await scanPage(page, { theme, storageKey: ADMIN_PREFS_KEY })
      expectNoSeriousViolations(results)
      // `scanPage` przeładowuje stronę przy zmianie motywu - tryb musi przetrwać.
      await expectMode(page, 'preview')
    })
  }
})

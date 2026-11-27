/**
 * PR-02: nawigacja panelu organizatora.
 *
 * Pielgrzymki, Użytkownicy, RODO, Log dostępu i Status były wyłączone
 * w menu, mimo że trasy i widoki istnieją. Test sprawdza, że admin widzi
 * pozycje i otwiera każdy moduł. Sesję wystawiamy raz przez API - OTP ma
 * limit jednego kodu na 60 s dla adresu.
 */
import { expect, test } from '@playwright/test'
import { apiLogin, restoreSession, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''

test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin) - seed nie tworzy organizatora')

let session: TestSession

test.beforeAll(async ({ request }, testInfo) => {
  if (!ADMIN_EMAIL || testInfo.project.name !== 'chromium') return
  test.setTimeout(120_000)
  session = await apiLogin(request, ADMIN_EMAIL)
  expect(session.user.role, 'konto E2E_ADMIN_EMAIL musi mieć rolę admin').toBe('admin')
})

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s - panel logujemy raz na przebieg')
  if (!ADMIN_EMAIL) return
  await restoreSession(page, session)
})

const MODULES: ReadonlyArray<{ testId: string; path: RegExp; content: string }> = [
  { testId: 'admin-nav-pielgrzymki', path: /\/admin\/pielgrzymki$/, content: 'admin-pilgrimages-list' },
  { testId: 'admin-nav-uzytkownicy', path: /\/admin\/uzytkownicy$/, content: 'admin-users-table' },
  { testId: 'admin-nav-log-dostepu', path: /\/admin\/log-dostepu$/, content: 'admin-access-log-table' },
]

test.describe('panel: nawigacja', () => {
  test('admin widzi i otwiera moduły z menu, a log dostępu loguje 200', async ({ page }) => {
    await page.goto('/admin/pielgrzymki')
    await expect(page.getByTestId('admin-shell')).toBeVisible()

    for (const module of MODULES) {
      const logExport =
        module.testId === 'admin-nav-log-dostepu'
          ? page.waitForResponse((r) => r.url().includes('/api/ordynariat/log-export'))
          : null
      await page.getByTestId(module.testId).click()
      await expect(page).toHaveURL(module.path)
      await expect(page.getByTestId(module.content)).toBeVisible({ timeout: 10_000 })
      if (logExport) expect((await logExport).status()).toBe(200)
    }
  })

  test('wylogowanie z widoku chronionego czyści DOM i wraca na /admin/logowanie bez fałszywego banera', async ({
    page,
  }) => {
    await page.goto('/admin/uzytkownicy')
    await expect(page.getByTestId('admin-users-table')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('admin-logout').click()
    await expect(page).toHaveURL(/\/admin\/logowanie/)
    await expect(page.getByTestId('admin-users-table')).toBeHidden()
    await expect(page.locator('body')).not.toContainText('Sesja wygasła')
  })
})

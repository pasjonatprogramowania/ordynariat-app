/**
 * Dostępność: skan axe-core tras krytycznych w obu motywach (T-12).
 *
 * Fail przy `serious`/`critical`; `moderate`/`minor` to ostrzeżenia.
 * Trasy są jawną listą — nowa trasa wymaga dopisania w tym pliku.
 * Fokus: każdy interaktywny element `/plan` ma widoczny obrys.
 */
import { expect, test } from '@playwright/test'
import { expectNoSeriousViolations, scanPage, setTheme } from './helpers/axe'
import { loginAs, uniqueEmail } from './helpers/auth'

const ROUTES = [
  '/logowanie',
  '/logowanie/kod',
  '/plan',
  '/modlitwy',
  '/spiewnik',
  '/mapa',
  '/zapis',
  '/dokumenty',
  '/zapisane-offline',
  '/moje-konto',
  '/ustawienia',
  '/msza',
] as const

test.describe('a11y: skan tras', () => {
  for (const route of ROUTES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${route} [${theme}]: brak naruszeń serious/critical`, async ({ page }) => {
        await page.goto(route)
        // Stabilizacja widoku przed skanem (zakaz sleep — czekamy na warunek).
        await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 15000 })
        const results = await scanPage(page, { theme })
        expectNoSeriousViolations(results)
      })
    }
  }

  test('/mapa po zalogowaniu: brak naruszeń serious/critical', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-a11y-map'))

    for (const theme of ['light', 'dark'] as const) {
      await page.goto('/mapa')
      await setTheme(page, theme)
      await expect(page.getByTestId('map-canvas')).toBeVisible()
      const results = await scanPage(page)
      expectNoSeriousViolations(results)
    }
  })

  test('fokus jest widoczny na elementach interaktywnych /plan', async ({ page }) => {
    // Logowanie OTP czeka na kod do 30 s i ma fallback z nowym adresem; przy domyślnych
    // 30 s budżetu testu pierwszy poll go zabija (CI). Mitigacja, nie usunięcie przyczyny: #445.
    test.setTimeout(120_000)
    // `/plan` wymaga sesji (guard przekierowuje gościa na logowanie).
    await loginAs(page, uniqueEmail('e2e-a11y-focus'))
    await page.goto('/plan')
    await expect(page.getByTestId('plan-title')).toBeVisible()
    await page.keyboard.press('Tab')
    const outline = await page.evaluate(() => {
      const active = document.activeElement
      if (!active) return 'none'
      const style = getComputedStyle(active)
      return `${style.outlineWidth} ${style.outlineStyle} ${style.boxShadow}`
    })
    expect(outline).not.toBe('0px none none')
  })

  test('dokument ma język polski', async ({ page }) => {
    await page.goto('/logowanie')
    await expect(page.getByTestId('login-email-input')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('pl')
  })

  test('skip link prowadzi do treści', async ({ page }) => {
    await page.goto('/logowanie')
    await expect(page.getByTestId('login-email-input')).toBeVisible()
    await page.keyboard.press('Tab')
    const skip = page.getByRole('link', { name: 'Przejdź do treści' })
    await expect(skip).toBeFocused()
    await expect(skip).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#main-content$/)
  })

  test('treść modlitwy ma co najmniej 16 px', async ({ page }) => {
    await page.goto('/modlitwy')
    const link = page.locator('a[href*="/modlitwy/"]').first()
    await expect(link).toBeVisible()
    await link.click()
    const section = page.locator('.prayer-section').first()
    await expect(section).toBeVisible()
    const fontSize = await section.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize).toBeGreaterThanOrEqual(16)
  })

  test('nowe konto: baner planu ma kontrast AA', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-a11y-plan-banner'))
    await page.goto('/plan')
    await expect(page.getByTestId('plan-awaiting-assignment')).toBeVisible()
    const results = await scanPage(page, { theme: 'light' })
    expectNoSeriousViolations(results)
  })

  test('szuflada: Esc zamyka i zwraca fokus na przycisk menu', async ({ page }) => {
    // Szuflada sterowana przyciskiem istnieje tylko na telefonie.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/plan')
    const menuButton = page.getByRole('button', { name: 'Otwórz menu' })
    await expect(menuButton).toBeVisible()
    await menuButton.click()
    const drawer = page.getByTestId('nav-drawer')
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(menuButton).toBeFocused()
  })
})

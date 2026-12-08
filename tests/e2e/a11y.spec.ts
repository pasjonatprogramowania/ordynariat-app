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

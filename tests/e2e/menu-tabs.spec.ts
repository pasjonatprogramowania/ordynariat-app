// Menu szuflady: ukrywanie i kolejność zakładek w Ustawieniach (issue #436, ADR-0072).
// Gość testuje bez sesji i bez backendu; zakładki wymagające logowania są widoczne w szufladzie
// (prowadzą do logowania), więc ukrycie i kolejność działają tak samo dla gościa i konta.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

const menuToggle = (page: Page, id: string): Locator => page.getByTestId(`settings-menu-${id}`)
const drawer = (page: Page): Locator => page.getByTestId('nav-drawer')
const drawerFirstItem = (page: Page): Locator => drawer(page).locator('.q-item').first()
const handle = (page: Page, id: string): Locator => page.getByTestId(`reorder-handle-${id}`)

const openMenu = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Otwórz menu' }).click()
  await expect(drawer(page)).toBeVisible()
}

// Telefon z planu (390×844); tam szuflada i pasek dolny są w użyciu.
test.use({ viewport: { width: 390, height: 844 } })

test.describe('menu szuflady - ukrywanie i kolejność (gość)', () => {
  test('ukrycie w Ustawieniach znika z szuflady i zostaje po przeładowaniu', async ({ page }) => {
    await page.goto('/ustawienia')
    await menuToggle(page, 'tlumacz').click()
    await expect(menuToggle(page, 'tlumacz')).toHaveAttribute('aria-checked', 'false')

    await openMenu(page)
    await expect(drawer(page).getByTestId('nav-translator')).toHaveCount(0)

    await page.reload()
    await openMenu(page)
    await expect(drawer(page).getByTestId('nav-translator')).toHaveCount(0)
  })

  test('zakładka przypięta na pasku zostaje na pasku, mimo ukrycia w szufladzie', async ({ page }) => {
    await page.goto('/ustawienia')
    await page.getByTestId('settings-bottom-nav-tlumacz').click()
    await expect(page.getByTestId('bottom-nav-tlumacz')).toBeVisible()

    await menuToggle(page, 'tlumacz').click()
    await openMenu(page)
    await expect(drawer(page).getByTestId('nav-translator')).toHaveCount(0)
    await expect(page.getByTestId('bottom-nav-tlumacz')).toBeVisible()
  })

  test('zakładka ukryta w szufladzie otwiera się po bezpośrednim adresie', async ({ page }) => {
    await page.goto('/ustawienia')
    await menuToggle(page, 'tlumacz').click()
    await expect(menuToggle(page, 'tlumacz')).toHaveAttribute('aria-checked', 'false')

    await page.goto('/tlumacz')
    await expect(page).toHaveURL(/\/tlumacz$/)
    // Sam URL nie dowodzi działania trasy (catch-all też zostawia adres): sprawdzamy widok tłumacza.
    await expect(page.getByTestId('translator-models-card')).toBeVisible()
  })

  test('strzałka w dół zmienia kolejność w szufladzie od razu', async ({ page }) => {
    await page.goto('/ustawienia')
    await page.getByTestId('reorder-down-zapis').click()

    await openMenu(page)
    await expect(drawerFirstItem(page)).toContainText('Profil pielgrzyma')
  })

  test('klawiatura: po przesunięciu strzałką fokus zostaje przy zakładce', async ({ page }) => {
    await page.goto('/ustawienia')
    await page.getByTestId('reorder-up-moje-konto').focus()
    await page.keyboard.press('Enter')

    // „Profil pielgrzyma” jest teraz pierwszy, więc „w górę” się wyłącza i fokus przechodzi na „w dół”.
    await expect(page.getByTestId('reorder-down-moje-konto')).toBeFocused()
  })

  test('przeciągnięcie uchwytem zmienia kolejność w szufladzie na żywo', async ({ page }) => {
    await page.goto('/ustawienia')
    const zapisHandle = handle(page, 'zapis')
    await zapisHandle.scrollIntoViewIfNeeded()

    const from = await zapisHandle.boundingBox()
    const target = await page.getByTestId('reorder-row-aktualnosci').boundingBox()
    expect(from).not.toBeNull()
    expect(target).not.toBeNull()

    // Upuszczenie tuż za środkiem wiersza „Aktualności” ustawia „Zapisz się” za nim.
    await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
    await page.mouse.down()
    await page.mouse.move(from!.x + from!.width / 2, target!.y + target!.height / 2 + 8, { steps: 12 })
    await page.mouse.up()

    await openMenu(page)
    // Przeciągnięty „Zapisz się” ląduje na trzecim miejscu, za „Aktualnościami”.
    await expect(drawer(page).locator('.q-item').nth(2)).toContainText('Zapisz się')
  })

  test('przywróć domyślne menu przywraca kolejność i widoczność', async ({ page }) => {
    await page.goto('/ustawienia')
    await menuToggle(page, 'tlumacz').click()
    await page.getByTestId('reorder-down-zapis').click()

    await page.getByTestId('settings-menu-reset').click()
    await expect(menuToggle(page, 'tlumacz')).toHaveAttribute('aria-checked', 'true')

    await openMenu(page)
    await expect(drawerFirstItem(page)).toContainText('Zapisz się')
    await expect(drawer(page).getByTestId('nav-translator')).toHaveCount(1)
  })

  test('przełącznik, uchwyt i strzałki mają strefę dotyku co najmniej 44 px', async ({ page }) => {
    await page.goto('/ustawienia')
    const row = page.locator('.q-item', { has: menuToggle(page, 'tlumacz') })
    expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)

    for (const testId of ['reorder-handle-zapis', 'reorder-up-tlumacz', 'reorder-down-tlumacz']) {
      const box = await page.getByTestId(testId).boundingBox()
      expect(box?.width ?? 0, testId).toBeGreaterThanOrEqual(44)
      expect(box?.height ?? 0, testId).toBeGreaterThanOrEqual(44)
    }
  })

  test('na 360 px sekcja Menu nie powoduje poziomego przewijania strony', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await page.goto('/ustawienia')
    await expect(menuToggle(page, 'tlumacz')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

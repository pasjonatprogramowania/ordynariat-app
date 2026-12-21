/**
 * Zakładki „Zapisz się” (`/zapis`) i „Profil pielgrzyma” (`/moje-konto`)
 * zostały usunięte z aplikacji pielgrzyma (#650).
 */
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

test.describe('usunięte trasy zapisu i profilu pielgrzyma (#650)', () => {
  test('menu nie pokazuje zakładek Zapisz się ani Profil pielgrzyma', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-removed-tabs'))
    const menuButton = page.getByRole('toolbar').getByLabel('Otwórz menu')
    if (await menuButton.isVisible()) await menuButton.click()
    await expect(page.getByTestId('nav-signup')).toHaveCount(0)
    await expect(page.getByTestId('nav-moje-konto')).toHaveCount(0)
  })

  test('bezpośrednie wejście na /zapis i /moje-konto pokazuje stronę 404', async ({ page }) => {
    await page.goto('/zapis')
    await expect(page.getByText('Nie znaleziono strony')).toBeVisible()
    await page.goto('/moje-konto')
    await expect(page.getByText('Nie znaleziono strony')).toBeVisible()
  })
})

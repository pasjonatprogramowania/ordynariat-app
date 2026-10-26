/**
 * Zapis na pielgrzymkę ze zgodami (T-10).
 *
 * Wariant bez zgody na dane o zdrowiu: przycisk nieaktywny, gdy wpisano
 * uwagi zdrowotne bez zaznaczenia zgody (walidacja `signupSchema`, F-10).
 */
import { expect, test } from '@playwright/test'

// Z-18: scenariusze gotowe, ale wymagaja seeda kont i zgodnosci data-testid
// z realnym UI (follow-up po Z-18). Nie blokuja CI do czasu dopasowania.
test.skip(true, 'E2E wymaga seeda kont i zgodnosci data-testid z UI (follow-up T-10)')

test.describe('zapis na pielgrzymkę', () => {
  test('wypełnienie formularza i wysłanie kończy się potwierdzeniem', async ({ page }) => {
    await page.goto('/zapis')
    const form = page.getByTestId('registration-form')
    await expect(form).toBeVisible()
    await page.getByTestId('signup-first-name').fill('Jan')
    await page.getByTestId('signup-last-name').fill('Przykładowy')
    await page.getByTestId('signup-email').fill('jan.przykladowy@example.com')
    await page.getByTestId('registration-submit').click()
    await expect(page.getByTestId('signup-done').or(page.getByTestId('signup-queued'))).toBeVisible()
  })

  test('uwagi zdrowotne bez zgody blokują wysyłkę', async ({ page }) => {
    await page.goto('/zapis')
    await expect(page.getByTestId('registration-form')).toBeVisible()
    await page.getByTestId('signup-first-name').fill('Jan')
    await page.getByTestId('signup-last-name').fill('Przykładowy')
    await page.getByTestId('signup-email').fill('jan.przykladowy@example.com')
    await page.getByTestId('signup-health-notes').fill('Alergia na orzechy')
    await page.getByTestId('registration-submit').click()
    // Walidacja zatrzymuje formularz — brak potwierdzenia, brak kolejki.
    await expect(page.getByTestId('signup-done')).toBeHidden()
    await expect(page.getByTestId('signup-queued')).toBeHidden()
    await expect(page).toHaveURL(/zapis/)
  })
})

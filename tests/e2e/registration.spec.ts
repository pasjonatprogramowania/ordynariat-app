/**
 * Zapis na pielgrzymkę ze zgodami (T-10).
 *
 * Wariant bez zgody na dane o zdrowiu: przycisk nieaktywny, gdy wpisano
 * uwagi zdrowotne bez zaznaczenia zgody (walidacja `signupSchema`, F-10).
 */
import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { findPilgrimageId, uniqueEmail } from './helpers/auth'

/** Wypełnia pola wymagane przez `signupSchema` (telefon jest obowiązkowy). */
const fillRequired = async (page: import('@playwright/test').Page, email: string): Promise<void> => {
  await page.getByTestId('registration-form').waitFor({ state: 'visible' })
  await page.getByTestId('signup-first-name').fill('Jan')
  await page.getByTestId('signup-last-name').fill('Przykładowy')
  await page.getByTestId('signup-email').fill(email)
  await page.locator('input[name="phone"]').fill('600100200')
  // `data-testid` siedzi na kontenerze zgody — klikamy wewnętrzny checkbox Quasara.
  await page.getByTestId('consent-processing').locator('.q-checkbox').click()
}

const openSignup = async (page: Page, request: APIRequestContext): Promise<void> => {
  const id = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
  await page.addInitScript((pilgrimageId) => {
    localStorage.setItem('ordynariat:pilgrimage', pilgrimageId)
  }, id)
  await page.goto('/zapis')
}

test.describe('zapis na pielgrzymkę', () => {
  test('wypełnienie formularza i wysłanie kończy się potwierdzeniem', async ({ page, request }) => {
    await openSignup(page, request)
    await fillRequired(page, uniqueEmail('e2e-signup'))
    await page.getByTestId('registration-submit').click()
    await expect(page.getByTestId('signup-done').or(page.getByTestId('signup-queued'))).toBeVisible()
  })

  test('uwagi zdrowotne bez zgody blokują wysyłkę', async ({ page, request }) => {
    await openSignup(page, request)
    await fillRequired(page, uniqueEmail('e2e-signup-health'))
    await page.getByTestId('signup-health-notes').fill('Alergia na orzechy')
    await expect(page.getByTestId('consent-health')).toBeVisible()
    await page.getByTestId('registration-submit').click()
    // Walidacja zatrzymuje formularz — brak potwierdzenia, brak kolejki.
    await expect(page.getByTestId('signup-done')).toBeHidden()
    await expect(page.getByTestId('signup-queued')).toBeHidden()
    await expect(page).toHaveURL(/zapis/)
  })
})

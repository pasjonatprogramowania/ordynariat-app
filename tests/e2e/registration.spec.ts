/**
 * Zapis na pielgrzymkę ze zgodami (T-10, PR-01).
 *
 * Zapis wymaga pól wojskowych (jednostka, stopień, stanowisko) oraz OBU zgód:
 * na przetwarzanie danych i na wizerunek. Przycisk jest nieaktywny, dopóki
 * obie zgody nie są zaznaczone; serwer odrzuca obejście (400).
 * Gość widzi publiczną listę pielgrzymek, a zalogowany zapis jest powiązany
 * z kontem i widoczny w „Moim koncie”.
 */
import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { findPilgrimageId, loginAs, uniqueEmail } from './helpers/auth'

/** Wypełnia wszystkie pola tekstowe wymagane przez `signupSchema`, bez zgód. */
const fillFields = async (page: Page, email: string): Promise<void> => {
  await page.getByTestId('registration-form').waitFor({ state: 'visible' })
  await page.getByTestId('signup-first-name').fill('Jan')
  await page.getByTestId('signup-last-name').fill('Przykładowy')
  await page.getByTestId('signup-email').fill(email)
  await page.locator('input[name="phone"]').fill('600100200')
  await page.getByTestId('signup-military-unit').fill('1 Batalion Łączności')
  await page.getByTestId('signup-rank').fill('porucznik')
  await page.getByTestId('signup-position').fill('dowódca plutonu')
}

/** Pola + obie zgody — dopiero wtedy submit jest aktywny. */
const fillRequired = async (page: Page, email: string): Promise<void> => {
  await fillFields(page, email)
  // `data-testid` siedzi na kontenerze zgody — klikamy wewnętrzny checkbox Quasara.
  await page.getByTestId('consent-processing').locator('.q-checkbox').click()
  await page.getByTestId('consent-image').locator('.q-checkbox').click()
}

const openSignup = async (page: Page, request: APIRequestContext): Promise<void> => {
  const id = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
  await page.goto(`/zapis?pielgrzymka=${id}`)
}

const openDrawerIfNeeded = async (page: Page): Promise<void> => {
  const cta = page.getByTestId('nav-signup')
  const menuButton = page.getByRole('toolbar').getByLabel('Otwórz menu')
  // Szuflada na desktopie (`show-if-above`) albo przycisk „Otwórz menu" na telefonie
  // (`lt-md`): czekamy na wariant dla tej szerokości, zamiast zgadywać.
  // Bezpośrednie `getByLabel('Menu')` łapie też `nav[data-testid=nav-drawer]`
  // (`aria-label` = ten sam tekst) — stąd zakres do toolbaru.
  await expect.poll(async () => (await cta.isVisible()) || (await menuButton.isVisible())).toBe(true)
  if (!(await cta.isVisible())) await menuButton.click()
  await expect(cta).toBeVisible()
}

test.describe('zapis na pielgrzymkę', () => {
  test('gość znajduje zapis w menu i wysyła formularz', async ({ page }) => {
    await page.goto('/')
    await openDrawerIfNeeded(page)
    await page.getByTestId('nav-signup').click()
    await expect(page).toHaveURL(/zapis/)
    await fillRequired(page, uniqueEmail('e2e-signup-guest'))
    await page.getByTestId('registration-submit').click()
    await expect(page.getByTestId('signup-done').or(page.getByTestId('signup-queued'))).toBeVisible()
  })

  test('wypełnienie formularza i wysłanie kończy się potwierdzeniem', async ({ page, request }) => {
    await openSignup(page, request)
    await fillRequired(page, uniqueEmail('e2e-signup'))
    await page.getByTestId('registration-submit').click()
    await expect(page.getByTestId('signup-done').or(page.getByTestId('signup-queued'))).toBeVisible()
  })

  test('przycisk zapisu jest nieaktywny dopóki obie zgody nie są zaznaczone', async ({ page, request }) => {
    await openSignup(page, request)
    await fillFields(page, uniqueEmail('e2e-signup-consents'))
    const submit = page.getByTestId('registration-submit')
    await expect(submit).toBeDisabled()
    await page.getByTestId('consent-processing').locator('.q-checkbox').click()
    await expect(submit).toBeDisabled()
    await page.getByTestId('consent-image').locator('.q-checkbox').click()
    await expect(submit).toBeEnabled()
  })

  test('zalogowany zapis jest powiązany z kontem i widoczny w Moim koncie', async ({ page, request }) => {
    const email = uniqueEmail('e2e-signup-user')
    await loginAs(page, email)
    await openSignup(page, request)
    await fillRequired(page, email)
    await page.getByTestId('registration-submit').click()
    await expect(page.getByTestId('signup-done')).toBeVisible()

    await page.getByTestId('signup-account-link').click()
    await expect(page).toHaveURL(/moje-konto/)
    await expect(page.getByTestId('account-signup')).toBeVisible()
    await expect(page.getByTestId('account-signup-status')).toContainText(/oczekujący|lista rezerwowa/)
  })
})

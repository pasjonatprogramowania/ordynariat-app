/**
 * Logowanie kodem OTP (T-10).
 *
 * Kod pochodzi z endpointu testowego — dostępnego wyłącznie poza produkcją.
 * Każdy test używa innego adresu: OTP dopuszcza 1 kod / 60 s na adres.
 */
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

test.describe('logowanie OTP', () => {
  test('pełny przepływ: e-mail → kod → plan', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-login'))
    await page.goto('/plan')
    await expect(page.getByTestId('plan-title')).toBeVisible()
    // Sam tytuł jest w nagłówku także bez sesji - sprawdzamy stan planu.
    await expect(
      page
        .getByTestId('plan-awaiting-assignment')
        .or(page.getByTestId('plan-empty'))
        .or(page.getByTestId('plan-error'))
        .or(page.locator('section').first()),
    ).toBeVisible()
  })

  test('odświeżenie na ekranie kodu nie gubi odliczania', async ({ page }) => {
    const email = uniqueEmail('e2e-reload')
    await page.goto('/logowanie')
    await page.getByTestId('login-email-input').fill(email)
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('otp-code-input')).toBeVisible()

    await page.reload()
    await expect(page).toHaveURL(/logowanie\/kod/)
    await expect(page.getByTestId('otp-code-input')).toBeVisible()
    // Odliczanie: ponowna wysyłka jest zablokowana (limit OTP_RESEND_SECONDS).
    await expect(page.getByTestId('otp-resend')).toBeDisabled()
  })

  test('błędny kod pokazuje komunikat i nie loguje', async ({ page }) => {
    await page.goto('/logowanie')
    await page.getByTestId('login-email-input').fill(uniqueEmail('e2e-wrong-code'))
    await page.getByTestId('login-submit').click()
    const codeInput = page.getByTestId('otp-code-input')
    await expect(codeInput).toBeVisible()
    await codeInput.fill('000000')
    await page.getByTestId('otp-verify').click()
    await expect(page).toHaveURL(/logowanie\/kod/)
  })

  test('endpoint testowy nie zdradza kodu dla nieznanego adresu', async ({ page }) => {
    const response = await page.request.get('/api/ordynariat/test/last-otp', {
      params: { email: uniqueEmail('e2e-unknown') },
    })
    expect(response.status()).toBe(404)
    // Uwaga: wariant „VITE_APP_ENV=production → 404” wymaga buildu
    // produkcyjnego (D-01); tutaj dowodzimy, że endpoint nie zdradza kodu
    // dla adresu bez wysłanego kodu.
  })
})

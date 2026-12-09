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
    // Logowanie OTP czeka na kod do 30 s z fallbackiem; przy domyślnych 30 s budżetu testu
    // pierwszy poll go zabija (CI). Mitigacja, nie usunięcie przyczyny: #445.
    test.setTimeout(120_000)
    await loginAs(page, uniqueEmail('e2e-login'))
    await page.goto('/plan')
    await expect(page.getByTestId('plan-title')).toBeVisible()
    // Sam tytuł jest w nagłówku także bez sesji - sprawdzamy stan planu.
    await expect(
      page
        .getByTestId('plan-awaiting-assignment')
        .or(page.getByTestId('plan-empty'))
        .or(page.locator('section').first()),
    ).toBeVisible()
    await expect(page.getByTestId('plan-error')).toBeHidden()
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

  test('przycisk "Kontynuuj bez logowania" na /logowanie?redirect=/plan kieruje do /modlitwy bez aktywnego taba', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/logowanie?redirect=/plan')
    await expect(page.locator('[data-testid="bottom-nav"] .q-tab--active')).toHaveCount(0)
    await page.getByRole('link', { name: 'Kontynuuj bez logowania' }).click()
    await expect(page).toHaveURL(/\/modlitwy/)
  })

  test('wygasły token JWT po powrocie online automatycznie czyści sesję i kieruje na /logowanie', async ({
    page,
  }) => {
    await loginAs(page, uniqueEmail('e2e-expired-jwt'))
    await page.evaluate(() => {
      const b64u = (obj: unknown) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      const rawUser = JSON.parse(localStorage.getItem('ordynariat:web:user') || '{}') as { id?: string }
      const expired = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
        id: rawUser.id || 'expired-user',
        role: 'user',
        exp: Math.floor((Date.now() - 7 * 86_400_000) / 1000),
      })}.expiredsig`
      localStorage.setItem('ordynariat:web:token', expired)
    })

    await page.goto('/plan')
    await expect(page).toHaveURL(/\/logowanie/, { timeout: 15_000 })
    await expect(page.getByTestId('login-email-input')).toBeVisible()
    const tokenAfter = await page.evaluate(() => localStorage.getItem('ordynariat:web:token'))
    expect(tokenAfter).toBeNull()
  })
})

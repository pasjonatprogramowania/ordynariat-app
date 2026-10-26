/**
 * Logowanie OTP w testach E2E (T-10).
 *
 * Kod pochodzi z endpointu testowego, który istnieje WYŁĄCZNIE poza
 * produkcją (`VITE_APP_ENV !== 'production'` + `E2E_TEST_HOOKS=1`).
 * Test negatywny (login-otp.spec.ts) dowodzi, że na produkcji zwraca 404.
 */
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

/** Pełny przepływ: e-mail → kod → widok po zalogowaniu. */
export const loginAs = async (page: Page, email: string): Promise<void> => {
  await page.goto('/logowanie')
  const emailInput = page.getByTestId('login-email-input')
  await expect(emailInput).toBeVisible()
  await emailInput.fill(email)
  await page.getByTestId('login-submit').click()

  const code = await readLastOtp(page, email)
  const codeInput = page.getByTestId('otp-code-input')
  await expect(codeInput).toBeVisible()
  await codeInput.fill(code)
  await page.getByTestId('otp-verify').click()
  await expect(page).toHaveURL(/plan|moje-konto/)
}

/** Kod z ostatniej wiadomości atrapy mailera (tylko środowiska testowe). */
export const readLastOtp = async (page: Page, email: string): Promise<string> => {
  const response = await page.request.get(`/api/ordynariat/test/last-otp?email=${encodeURIComponent(email)}`)
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as { code?: unknown }
  expect(typeof body.code).toBe('string')
  return body.code as string
}

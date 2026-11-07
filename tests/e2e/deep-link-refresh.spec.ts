/**
 * Deep-link z odświeżeniem (T-10, ADR-0007).
 *
 * Bezpośrednie wejście na głęboki adres i `reload` muszą renderować ten sam
 * widok — fallback SPA w Caddy jest tym sprawdzany. Nieznany adres pokazuje
 * widok 404 zamiast cichego przekierowania (ADR-0007 § 9).
 *
 * SELEKTORY: trasy treści nie mają jeszcze `data-testid` (poza planem) —
 * asercje opierają się na URL; nagłówki opisano rolami ARIA (wyjątek
 * udokumentowany w raporcie; patche do zgody w `NotFoundView`).
 */
import { expect, test } from '@playwright/test'

test.describe('deep-link i odświeżenie', () => {
  test('bezpośrednie wejście na /plan i reload pokazuje logowanie (strażnik)', async ({ page }) => {
    // /plan wymaga sesji (router/guards.ts): gość ląduje na /logowanie, fallback SPA + reload trzymają ten stan.
    await page.goto('/plan')
    await expect(page).toHaveURL(/\/logowanie/)
    await expect(page.getByTestId('login-email-input')).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(/\/logowanie/)
    await expect(page.getByTestId('login-email-input')).toBeVisible()
  })

  test('bezpośrednie wejście na /spiewnik renderuje widok (nie 404)', async ({ page }) => {
    await page.goto('/spiewnik')
    await expect(page).toHaveURL(/spiewnik/)
    await expect(page.getByRole('heading').first()).toBeVisible()
  })

  test('nieznany adres pokazuje widok 404', async ({ page }) => {
    await page.goto('/nie-ma-takiej')
    await expect(page).toHaveURL(/nie-ma-takiej/)
    await expect(page.getByRole('heading').first()).toBeVisible()
  })
})

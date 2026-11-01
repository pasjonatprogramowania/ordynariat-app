// Śpiewnik: stronicowanie 30/stronę, doładowanie przy przewijaniu,
// wyszukiwanie serwerowe i link do YouTube (bez przypiętego nagrania).
import { test, expect } from '@playwright/test'

test.describe('Śpiewnik', () => {
  test('pierwsza strona ma 30 pozycji, przewijanie doładowuje kolejne', async ({ page }) => {
    await page.goto('/spiewnik')
    const items = page.locator('.q-page .q-list .q-item')
    await expect(items.first()).toBeVisible()
    await expect.poll(async () => items.count()).toBe(30)

    await page.locator('.q-page-container').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect.poll(async () => items.count(), { timeout: 15000 }).toBeGreaterThan(30)
  })

  test('wyszukiwanie idzie do serwera i zawęża listę', async ({ page }) => {
    await page.goto('/spiewnik')
    const items = page.locator('.q-page .q-list .q-item')
    await expect(items.first()).toBeVisible()

    await page.locator('input[name="songbook-search"]').fill('Nie ma problemu')
    await expect.poll(async () => items.count(), { timeout: 15000 }).toBeLessThanOrEqual(5)
    const result = page.locator('.q-item', { hasText: 'Nie ma problemu' }).first()
    await expect(result).toBeVisible()
    await expect(result).toContainText('G B A D')
  })

  test('szczegóły pieśni mają link do wyszukiwania YouTube, gdy brak nagrania', async ({ page }) => {
    await page.goto('/spiewnik/nie-ma-problemu')
    await expect(page.getByRole('heading', { name: 'Nie ma problemu' })).toBeVisible()

    const youtube = page.getByRole('link', { name: 'Szukaj na YouTube' })
    await expect(youtube).toBeVisible()
    await expect(youtube).toHaveAttribute('href', /youtube\.com\/results\?search_query=Nie/)
  })
})

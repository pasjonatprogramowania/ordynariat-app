// Śpiewnik: stronicowanie 30/stronę, doładowanie przy przewijaniu,
// wyszukiwanie serwerowe i link do YouTube (bez przypiętego nagrania).
import { test, expect } from '@playwright/test'

test.describe('Śpiewnik', () => {
  test('pierwsza strona ładuje się od razu, przewijanie doładowuje kolejne', async ({ page }) => {
    await page.goto('/spiewnik')
    const items = page.locator('.q-page .q-list .q-item')
    await expect(items.first()).toBeVisible()
    // Gość widzi śpiewnik publiczny (200/stronę), zalogowany z pielgrzymką — 30/stronę.
    // Po imporcie pełnego katalogu jest ~2600 pieśni, więc jedna strona to co najmniej 30
    // pozycji (render mniej o duplikaty slugów między pielgrzymkami).
    await expect.poll(async () => items.count(), { timeout: 15000 }).toBeGreaterThanOrEqual(30)

    const before = await items.count()
    await page.locator('.q-page-container').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect.poll(async () => items.count(), { timeout: 15000 }).toBeGreaterThan(before)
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

  test('akordy są przy wersie, kliknięcie zmienia tonację', async ({ page }) => {
    await page.goto('/spiewnik/nie-ma-problemu')
    const first = page.locator('button.utd-chord').first()
    // Detal pieśni doładowuje się z API po nawigacji; 15 s pokrywa zimny start
    // dużego katalogu (wcześniej 5 s dawało fałszywe czerwone przy obciążeniu).
    await expect(first).toBeVisible({ timeout: 15_000 })
    const before = ((await first.textContent()) ?? '').trim()

    await first.click()

    await expect(first).not.toHaveText(before)
    await expect(page.getByRole('img', { name: 'Chwyt A' })).toBeVisible()
  })

  test('kliknięcie diagramu przełącza instrument', async ({ page }) => {
    await page.goto('/spiewnik/nie-ma-problemu')
    await expect(page.locator('[title*="ukulele"]').first()).toBeVisible({ timeout: 15_000 })
    await page.locator('[title*="ukulele"]').first().click()
    await expect(page.locator('[title*="wrócić"]').first()).toBeVisible()
  })

  test('udostępnianie pokazuje link do konkretnego utworu', async ({ page }) => {
    await page.goto('/spiewnik/nie-ma-problemu')
    await expect(page.getByRole('button', { name: 'Udostępnij' })).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Udostępnij' }).click()
    await expect(page.getByText('Link do utworu')).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Link do utworu' })).toHaveValue(
      /\/spiewnik\/nie-ma-problemu/,
    )
  })

  test('mobile 360 i 390: ikony +20% bez poziomego przewijania', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 800 })
    await page.goto('/spiewnik/nie-ma-problemu')
    await expect(page.getByRole('heading', { name: 'Nie ma problemu' })).toBeVisible({
      timeout: 15_000,
    })
    const icon = page.locator('.utd-song-view .q-btn .q-icon').first()
    const desktop = (await icon.boundingBox())?.width ?? 0
    expect(desktop).toBeGreaterThan(0)

    for (const [width, height] of [
      [360, 640],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height })
      await expect.poll(async () => (await icon.boundingBox())?.width ?? 0).toBeGreaterThan(desktop)

      const mobile = (await icon.boundingBox())?.width ?? 0
      expect(mobile / desktop, `${width}px: ${mobile}px / ${desktop}px`).toBeGreaterThanOrEqual(1.19)

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, `${width}px: poziomy overflow`).toBeLessThanOrEqual(0)
    }
  })
})

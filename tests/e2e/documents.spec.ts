// Dokumenty: podgląd PDF w oknie, strona drukowania i jasne etykiety w trybie ciemnym.
import { test, expect } from '@playwright/test'

test.describe('Dokumenty', () => {
  test('PDF może być osadzony w podglądzie (same-origin)', async ({ request }) => {
    const response = await request.head('/documents/NASZA_SLUZBA_12_2025.pdf')
    expect(response.ok()).toBe(true)
    expect(response.headers()['x-frame-options']).toBe('SAMEORIGIN')
    expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'self'")
  })

  test('PDF ma podgląd i stronę drukowania', async ({ page }) => {
    await page.addInitScript(() => {
      window.print = () => undefined
    })
    await page.goto('/dokumenty')

    const preview = page.getByRole('button', { name: /Podgląd: Nasza służba 12\/2025/ })
    await expect(preview).toBeVisible()
    await preview.click()

    const frame = page.locator('iframe[title="Nasza służba 12/2025"]')
    await expect(frame).toBeVisible()
    await expect(frame).toHaveAttribute('src', /documents\/NASZA_SLUZBA_12_2025\.pdf/)

    await page.locator('.utd-doc-preview').getByRole('button', { name: 'Drukuj' }).click()
    await expect(page).toHaveURL(/\/dokumenty\/druk\/nasza-sluzba-12-2025/)
    await expect(page.locator('iframe.utd-print-frame')).toHaveAttribute(
      'src',
      /documents\/NASZA_SLUZBA_12_2025\.pdf/,
    )
  })

  test('przyciski mają jasny napis w trybie ciemnym', async ({ page }) => {
    await page.goto('/dokumenty')

    const preview = page.getByRole('button', { name: /Podgląd: Nasza służba 12\/2025/ })
    await expect(preview).toBeVisible()
    await page.evaluate(() => document.body.classList.add('body--dark'))

    const color = await preview.evaluate((element) => getComputedStyle(element).color)

    expect(color).toBe('rgb(242, 242, 245)')
  })
})

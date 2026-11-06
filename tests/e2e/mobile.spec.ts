// Widoki mobilne na Pixel 7 (Chromium): sygnał wczesny przed testem APK.
// Projekt `pixel-7` w playwright.config.ts; na desktopie test jest pomijany.
import { test, expect } from '@playwright/test'

test.describe('Widoki mobilne (Pixel 7)', () => {
  test.skip(({ isMobile }) => !isMobile, 'tylko projekt mobilny')

  for (const path of ['/plan', '/spiewnik', '/dokumenty']) {
    test(`${path} renderuje się bez poziomego przewijania`, async ({ page }) => {
      await page.goto(path)

      await expect(page.locator('#app')).toBeVisible()
      await expect(page.locator('.q-page').first()).toBeVisible()

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow).toBeLessThanOrEqual(1)
    })
  }

  test('panel organizatora renderuje się na telefonie', async ({ page }) => {
    const response = await page.goto('/admin/')

    expect(response?.status()).toBe(200)
    await expect(page.locator('#app')).toBeVisible()
  })
})

// Widoki mobilne na Pixel 7 (Chromium): sygnał wczesny przed testem APK.
// Projekt `pixel-7` w playwright.config.ts; na desktopie test jest pomijany.
import { test, expect } from '@playwright/test'

test.describe('Widoki mobilne (Pixel 7)', () => {
  test.skip(({ isMobile }) => !isMobile, 'tylko projekt mobilny')

  for (const path of ['/logowanie', '/spiewnik', '/modlitwy', '/zapisane-offline']) {
    test(`${path} renderuje się bez poziomego przewijania i z polami >= 16px`, async ({ page }) => {
      await page.goto(path)

      await expect(page.locator('#app')).toBeVisible()
      await expect(page.locator('.q-page').first()).toBeVisible()

      const metrics = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        inputsUnder16: [...document.querySelectorAll('input, textarea')]
          .filter((el) => {
            const rect = el.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0 && parseFloat(getComputedStyle(el).fontSize) < 16
          })
          .map((el) => ({ tag: el.tagName, fs: getComputedStyle(el).fontSize })),
      }))
      expect(metrics.overflow).toBeLessThanOrEqual(1)
      expect(metrics.inputsUnder16).toEqual([])
    })
  }

  test('panel organizatora renderuje się na telefonie', async ({ page }) => {
    const response = await page.goto('/admin/')

    expect(response?.status()).toBe(200)
    await expect(page.locator('#app')).toBeVisible()
  })
})

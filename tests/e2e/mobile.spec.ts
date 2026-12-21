// Widoki mobilne na Pixel 7 (Chromium): sygnał wczesny przed testem APK.
// Projekt `pixel-7` w playwright.config.ts; na desktopie test jest pomijany.
import { test, expect } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

test.describe('Widoki mobilne (Pixel 7)', () => {
  test.skip(({ isMobile }) => !isMobile, 'tylko projekt mobilny')

  for (const path of ['/logowanie', '/spiewnik', '/modlitwy']) {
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

  test('dolna nawigacja mieści 5 zakładek na 360 px, także przy 118% tekstu', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    // Gość widzi 2 zakładki (plan, mapa i czat wymagają konta), więc 5 mierzymy po zalogowaniu.
    await loginAs(page, uniqueEmail('e2e-nav'))
    const measure = () =>
      page.evaluate(() => {
        const nav = document.querySelector('[data-testid="bottom-nav"]')
        if (!nav) return { count: 0, clipped: ['brak nawigacji'] }
        const tabs = [...nav.querySelectorAll('.q-tab')]
        return {
          count: tabs.length,
          clipped: tabs
            .filter((tab) => tab.getBoundingClientRect().right > window.innerWidth + 1)
            .map((tab) => tab.textContent?.trim() ?? ''),
        }
      })

    await page.goto('/spiewnik')
    await expect(page.getByTestId('bottom-nav')).toBeVisible()
    expect(await measure()).toEqual({ count: 5, clipped: [] })

    await page.addInitScript(() =>
      localStorage.setItem('ordynariat:prefs', JSON.stringify({ dark: false, fontScale: 118, locale: 'pl' })),
    )
    await page.reload()
    await expect(page.getByTestId('bottom-nav')).toBeVisible()
    expect(await measure()).toEqual({ count: 5, clipped: [] })
  })
})

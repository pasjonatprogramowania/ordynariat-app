import { expect, test } from '@playwright/test'

test.describe('responsywność', () => {
  test('dolna nawigacja jest tylko na telefonie', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/logowanie')
    await expect(page.getByTestId('bottom-nav')).toBeHidden()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByTestId('bottom-nav')).toBeVisible()
  })

  test('zakładki dolnej nawigacji mieszczą się w 390 i 360 px', async ({ page }) => {
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/logowanie')
      const overflow = await page.getByTestId('bottom-nav').evaluate((el) => {
        const content = el.querySelector('.q-tabs__content')
        return content ? content.scrollWidth - content.clientWidth : 0
      })
      expect(overflow, `overflow przy ${width}px`).toBeLessThanOrEqual(0)
    }
  })
})

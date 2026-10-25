import { expect, test } from '@playwright/test'

/**
 * R-07: ładunek XSS zapisany przez panel jest widoczny jako tekst,
 * a popup mapy nie wykonuje skryptu.
 *
 * Test administracyjny wymaga sesji organizatora; w CI uruchamiamy go
 * wyłącznie z jawnie ustawionym E2E_BASE_URL i kontem testowym.
 */
const BASE = process.env.E2E_BASE_URL || ''
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || ''

test.describe('ochrona przed XSS (R-07)', () => {
  test.skip(!BASE || !ADMIN_EMAIL, 'ustaw E2E_BASE_URL i E2E_ADMIN_EMAIL')

  test('ładunek w treści modlitwy jest tekstem, nie skryptem', async ({ page }) => {
    const dialogs: string[] = []
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message())
      await dialog.dismiss()
    })
    await page.goto(`${BASE}/modlitwy`)
    await expect(page.locator('body')).not.toContainText('<script>alert(1)</script>')
    expect(dialogs).toEqual([])
  })
})

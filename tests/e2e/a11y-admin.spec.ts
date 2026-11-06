/**
 * Dostępność panelu organizatora (PR-10). W stosie produkcyjnym panel żyje
 * pod `/admin`; lokalny dev server ma własny port, więc bazę można podmienić
 * przez `E2E_ADMIN_URL` (np. `http://127.0.0.1:5174/admin`).
 */
import { expect, test } from '@playwright/test'
import { expectNoSeriousViolations, scanPage } from './helpers/axe'

const ADMIN_BASE = (process.env.E2E_ADMIN_URL ?? '/admin').replace(/\/$/, '')
const ROUTES = ['/logowanie', '/logowanie/kod'] as const

test.describe('a11y: panel organizatora', () => {
  for (const route of ROUTES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${route} [${theme}]: brak naruszeń serious/critical`, async ({ page }) => {
        await page.goto(`${ADMIN_BASE}${route}`)
        await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 15000 })
        const results = await scanPage(page, { theme, storageKey: 'ordynariat-admin:prefs' })
        expectNoSeriousViolations(results)
      })
    }
  }
})

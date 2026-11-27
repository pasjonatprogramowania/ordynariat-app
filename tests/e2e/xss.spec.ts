import { expect, test } from '@playwright/test'
import { apiLogin, findPilgrimageId } from './helpers/auth'

/**
 * R-07: ładunek XSS zapisany przez panel jest renderowany jako tekst,
 * nie wykonywany jako kod JS (zero `v-html` na treściach).
 */
const BASE = process.env.E2E_BASE_URL || ''
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || ''
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'

test.describe('ochrona przed XSS (R-07)', () => {
  test.skip(!BASE || !ADMIN_EMAIL, 'ustaw E2E_BASE_URL i E2E_ADMIN_EMAIL')

  test('ładunek XSS zapisany w modlitwie renderuje się jako tekst i nie uruchamia skryptu', async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s - test XSS uruchamiany na Chromium')
    test.setTimeout(120_000)

    const session = await apiLogin(request, ADMIN_EMAIL)
    const pilgrimageId = await findPilgrimageId(request, PILGRIMAGE_SLUG)
    const slug = `e2e-xss-${Date.now()}`
    const payload = '<img src=x onerror="window.__xssFired=true"><script>window.__xssFired=true</script>'

    const created = await request.post('/api/collections/prayers/records', {
      headers: { Authorization: session.token },
      data: {
        pilgrimage: pilgrimageId,
        slug,
        title: `Modlitwa XSS ${slug}`,
        category: 'Test',
        body: payload,
        is_published: true,
        license_status: 'public_domain',
        source_name: 'Test E2E',
        source_url: 'https://example.org/xss',
        source_accessed_at: '2026-01-01',
        verified_at: '2026-01-01',
        verified_by: 'E2E',
      },
    })
    expect(created.ok(), `utworzenie modlitwy XSS: ${created.status()}`).toBe(true)
    const record = (await created.json()) as { id: string }

    try {
      const dialogs: string[] = []
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message())
        await dialog.dismiss()
      })
      await page.goto(`${BASE}/modlitwy/${slug}`)
      await expect(page.getByRole('heading', { name: `Modlitwa XSS ${slug}` })).toBeVisible({
        timeout: 15_000,
      })
      await expect(page.locator('main')).toContainText(payload)
      const fired = await page.evaluate(() => Boolean((window as { __xssFired?: boolean }).__xssFired))
      expect(fired).toBe(false)
      expect(dialogs).toEqual([])
    } finally {
      await request.delete(`/api/collections/prayers/records/${record.id}`, {
        headers: { Authorization: session.token },
      })
    }
  })
})

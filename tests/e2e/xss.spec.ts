import { expect, test } from '@playwright/test'
import { apiLogin, findPilgrimageId, loginAs, restoreSession, uniqueEmail } from './helpers/auth'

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

  test('profil i punkt mapy z payloadem XSS renderują się jako tekst (#244)', async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s - test XSS uruchamiany na Chromium')
    test.setTimeout(120_000)

    const adminSession = await apiLogin(request, ADMIN_EMAIL)
    const pilgrimageId = await findPilgrimageId(request, PILGRIMAGE_SLUG)
    const userEmail = uniqueEmail('e2e-xss-profile')
    const password = `Test-${Date.now()}A1!`
    const namePayload = '<img src=x onerror=alert(1)>'
    const pointPayload = '<script>alert(1)</script>'

    const userRes = await request.post('/api/collections/users/records', {
      headers: { Authorization: adminSession.token },
      data: {
        email: userEmail,
        password,
        passwordConfirm: password,
        role: 'user',
        assigned_pilgrimage: pilgrimageId,
        verified: true,
        emailVisibility: true,
      },
    })
    expect(userRes.ok(), `utworzenie konta testowego: ${userRes.status()}`).toBe(true)
    const user = (await userRes.json()) as { id: string }

    const pointRes = await request.post('/api/collections/map_points/records', {
      headers: { Authorization: adminSession.token },
      data: {
        pilgrimage: pilgrimageId,
        name: pointPayload,
        description: namePayload,
        lat: 10.1234,
        lng: 10.1234,
        category: 'punkty',
        is_published: true,
      },
    })
    expect(pointRes.ok(), `utworzenie punktu mapy: ${pointRes.status()}`).toBe(true)
    const point = (await pointRes.json()) as { id: string }

    const dialogs: string[] = []
    const cspErrors: string[] = []
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message())
      await dialog.dismiss()
    })
    page.on('console', (message) => {
      if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
        cspErrors.push(message.text())
      }
    })

    try {
      // Profil: zapis imienia i nazwiska przez formularz, potem podgląd w Moim koncie.
      await loginAs(page, userEmail)
      await page.goto(`${BASE}/zapis?pielgrzymka=${pilgrimageId}`)
      await expect(page.getByTestId('registration-form')).toBeVisible({ timeout: 15_000 })
      await page.getByTestId('signup-first-name').fill(namePayload)
      await page.getByTestId('signup-last-name').fill(pointPayload)
      await page.getByTestId('signup-email').fill(userEmail)
      await page.locator('input[name="phone"]').fill('600100200')
      await page.getByTestId('signup-military-unit').fill('1 Batalion Łączności')
      await page.getByTestId('signup-rank').fill('porucznik')
      await page.getByTestId('signup-position').fill('dowódca plutonu')
      await page.getByTestId('consent-processing').locator('.q-checkbox').click()
      await page.getByTestId('consent-image').locator('.q-checkbox').click()
      await page.getByTestId('registration-submit').click()
      await expect(page.getByTestId('signup-done')).toBeVisible({ timeout: 15_000 })
      await page.getByTestId('signup-account-link').click()
      await expect(page).toHaveURL(/moje-konto/)

      const contactCard = page.getByTestId('account-contact-card')
      await expect(contactCard).toContainText(namePayload)
      await expect(contactCard).toContainText(pointPayload)
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
      await page.reload()
      await expect(contactCard).toContainText(namePayload)
      await expect(contactCard).toContainText(pointPayload)
      await expect(page.locator('img[src="x"]')).toHaveCount(0)

      // Mapa: lista punktów, marker i popup z nazwą punktu jako tekst.
      await page.goto(`${BASE}/mapa`)
      await expect(page.getByTestId('map-canvas')).toBeVisible({ timeout: 15_000 })
      const mapList = page.getByTestId('map-list')
      await expect(mapList).toContainText(pointPayload, { timeout: 15_000 })
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
      await expect(page.locator('main script').filter({ hasText: 'alert(1)' })).toHaveCount(0)
      const marker = page.locator(`.leaflet-marker-icon[title="${pointPayload}"]`)
      await expect(marker).toBeVisible({ timeout: 15_000 })
      await marker.click()
      await expect(page.locator('.leaflet-popup-content')).toContainText(pointPayload)
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
      await page.reload()
      await expect(page.getByTestId('map-list')).toContainText(pointPayload, { timeout: 15_000 })
      await expect(page.locator('img[src="x"]')).toHaveCount(0)

      // Panel: tabela punktów i podgląd punktu jako tekst, bez wykonania skryptu.
      await restoreSession(page, adminSession)
      await page.addInitScript(
        ([id]) => {
          localStorage.setItem(
            'ordynariat:admin:pilgrimage',
            JSON.stringify({ id, name: '', selectedAt: new Date().toISOString() }),
          )
        },
        [pilgrimageId],
      )
      await page.goto(`${BASE}/admin/punkty`)
      const table = page.getByTestId('admin-mappoints-table')
      await expect(table).toBeVisible({ timeout: 15_000 })
      await expect(table).toContainText(pointPayload)
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
      await page.getByTestId(`admin-mappoint-edit-${point.id}`).click()
      const nameInput = page.getByTestId('admin-mappoint-form').locator('input').first()
      await expect(nameInput).toHaveValue(pointPayload)
      await expect(page.locator('img[src="x"]')).toHaveCount(0)

      expect(dialogs).toEqual([])
      expect(cspErrors).toEqual([])
    } finally {
      await request.delete(`/api/collections/map_points/records/${point.id}`, {
        headers: { Authorization: adminSession.token },
      })
      const participants = await request.get(
        `/api/collections/participants/records?filter=${encodeURIComponent(`email = "${userEmail}"`)}`,
        { headers: { Authorization: adminSession.token } },
      )
      if (participants.ok()) {
        const body = (await participants.json()) as { items?: Array<{ id: string }> }
        for (const item of body.items ?? []) {
          await request.delete(`/api/collections/participants/records/${item.id}`, {
            headers: { Authorization: adminSession.token },
          })
        }
      }
      await request.delete(`/api/collections/users/records/${user.id}`, {
        headers: { Authorization: adminSession.token },
      })
    }
  })
})

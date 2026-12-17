/**
 * Wysokość mapy w procentach (#366): wybór w Ustawieniach zostaje po przeładowaniu
 * i mapa zajmuje tyle wysokości okna, ile ustawiono (tolerancja 2 pp).
 * Audyt mobile: brak poziomego scrolla na telefonach i w poziomie.
 */
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

const HEIGHT_TOLERANCE = 0.02

test.describe('Wysokość mapy z Ustawień (#366)', () => {
  test('40% w Ustawieniach zostaje po przeładowaniu i daje ~40% wysokości okna', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-map-height'))

    await page.goto('/ustawienia')
    const slider = page.getByRole('slider', { name: 'Wysokość mapy' })
    await expect(slider).toHaveAttribute('aria-valuenow', '50')

    await slider.focus()
    for (let step = 0; step < 2; step += 1) {
      await page.keyboard.press('ArrowLeft')
    }
    await expect(slider).toHaveAttribute('aria-valuenow', '40')

    await page.reload()
    await expect(slider).toHaveAttribute('aria-valuenow', '40')

    await page.goto('/mapa')
    await page.reload()
    const canvas = page.getByTestId('map-canvas')
    await expect(canvas).toBeVisible()
    const box = await canvas.boundingBox()
    const innerHeight = await page.evaluate(() => window.innerHeight)
    const ratio = (box?.height ?? 0) / innerHeight
    expect(Math.abs(ratio - 0.4)).toBeLessThanOrEqual(HEIGHT_TOLERANCE)
  })

  test('"Przywróć 50%" wraca do 50%', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-map-reset'))

    await page.goto('/ustawienia')
    const slider = page.getByRole('slider', { name: 'Wysokość mapy' })
    await slider.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuenow', '45')

    await page.getByTestId('map-height-reset').click()
    await expect(slider).toHaveAttribute('aria-valuenow', '50')
  })

  test('lista punktów pozostaje widoczna nad stopką przy 60% i 90%', async ({ page }) => {
    // ponytail: dłuższy budżet na logowanie OTP — pierwszy poll (30 s) i fallback (30 s) nie mieszczą się w 30 s testu — issue #445
    test.setTimeout(120_000)
    await loginAs(page, uniqueEmail('e2e-map-list'))

    for (const height of [60, 90]) {
      await page.goto('/mapa')
      await page.evaluate((value) => {
        const raw = localStorage.getItem('ordynariat:prefs')
        const prefs = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
        localStorage.setItem('ordynariat:prefs', JSON.stringify({ ...prefs, mapHeight: value }))
      }, height)
      await page.reload()

      await expect(page.getByTestId('map-canvas')).toBeVisible()
      const list = page.getByTestId('map-list')
      await expect(list).toBeVisible()
      const heading = page.getByRole('heading', { name: 'Punkty na mapie' })
      await expect(heading).toBeVisible()
      await expect(page.getByTestId('map-toggle-panel')).toBeVisible()
      await expect(page.getByText('Brak aktywnej pielgrzymki')).toBeVisible()

      const headingBox = await heading.boundingBox()
      const footerTop = await page.evaluate(() => {
        // Stopka jest ukryta od md w górę (lt-md w AppShell): ukryta nie zasłania listy.
        const footer = document.querySelector('.q-footer')
        return footer && footer.getClientRects().length > 0
          ? footer.getBoundingClientRect().top
          : window.innerHeight
      })
      expect(headingBox, `nagłówek listy przy ${height}%`).not.toBeNull()
      expect(headingBox!.y + headingBox!.height).toBeLessThanOrEqual(footerTop)
    }
  })
})

const AUDIT_VIEWPORTS = [
  { name: 'telefon 360x640', width: 360, height: 640 },
  { name: 'telefon 390x844', width: 390, height: 844 },
  { name: 'poziomo 844x390', width: 844, height: 390 },
] as const

test.describe('Audyt mobile: mapa i ustawienia (#366)', () => {
  for (const viewport of AUDIT_VIEWPORTS) {
    test(`bez poziomego scrolla - ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await loginAs(page, uniqueEmail('e2e-map-audit'))

      for (const path of ['/ustawienia', '/mapa']) {
        await page.goto(path)
        await expect(page.locator('main')).toBeVisible()
        const overflowPx = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        expect(overflowPx, `poziomy scroll na ${path}`).toBeLessThanOrEqual(0)
      }
      await expect(page.getByTestId('map-canvas')).toBeVisible()
      await expect(page.getByTestId('map-toggle-panel')).toBeVisible()
      await expect(page.getByTestId('map-toggle-map')).toBeVisible()
      await expect(page.getByTestId('map-search')).toBeVisible()
      // Pasek sterowania jednym wierszem - środki przycisków na jednej osi pionowej (#569).
      const rowCenters = await page.locator('.map-toolbar .q-btn').evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect()
          return Math.round(box.top + box.height / 2)
        }),
      )
      expect(new Set(rowCenters).size, `pasek mapy w jednym wierszu - ${viewport.name}`).toBe(1)
    })
  }
})

/**
 * Mapa po przeładowaniu i bezpośrednim wejściu na /mapa (#295).
 *
 * Sesja odtwarza się z localStorage, więc Leaflet ma zainicjalizować się także
 * po reloadzie; mapa nie może zostać pusta do ponownego wejścia w trasę.
 * Markery zależą od danych pielgrzymki z seedu, dlatego test sprawdza instancję
 * Leaflet (klasa kontenera i kontrolka zoomu), która powstaje dopiero po inicjalizacji.
 */
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

test.describe('Mapa po reloadzie i deep-linku (#295)', () => {
  test('bezpośrednie wejście na /mapa i reload inicjalizują Leaflet', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-map-reload'))

    await page.goto('/mapa')
    const canvas = page.getByTestId('map-canvas')
    await expect(canvas).toHaveClass(/leaflet-container/)
    await expect(canvas.locator('.leaflet-control-zoom')).toBeVisible()

    await page.reload()
    await expect(canvas).toHaveClass(/leaflet-container/)
    await expect(canvas.locator('.leaflet-control-zoom')).toBeVisible()
  })
})

/**
 * E2E pobierania modeli w tle (issue #432, ADR-0074) na ekranie „Msza”.
 *
 * Serwer modeli (huggingface.co, *.hf.co) jest atrapą, która nie odpowiada: pobieranie
 * wisi na pierwszym pliku. Test nie wychodzi do sieci i nie pobiera prawdziwych wag.
 */
import { expect, test, type Page, type Request } from '@playwright/test'

/** Przejście w aplikacji (bez przeładowania strony) przez menu boczne. */
const openFromMenu = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name }).click()

const isModelHost = (url: string): boolean => {
  const host = new URL(url).hostname
  return host === 'huggingface.co' || host.endsWith('.hf.co')
}

test.describe('pobieranie modeli w tle', () => {
  test('zmiana zakładki nie przerywa pobierania, Zatrzymaj wstrzymuje ruch, Przerwij czyści', async ({
    page,
    context,
  }) => {
    const modelRequests: Request[] = []
    // Atrapa CDN: żądanie zawisa, więc pobieranie trwa, dopóki go nie przerwiemy.
    await context.route(isModelHost, () => undefined)
    context.on('request', (request) => {
      if (isModelHost(request.url())) modelRequests.push(request)
    })

    await page.goto('/msza')
    await page.getByTestId('live-mass-download-btn').click()
    const controls = page.getByTestId('model-download-live')
    await expect(controls).toHaveAttribute('data-state', 'downloading')
    // Przed pierwszym plikiem modelu worker zapisuje lokalny runtime ONNX/WASM (kilkanaście MB).
    await expect.poll(() => modelRequests.length, { timeout: 30_000 }).toBeGreaterThan(0)

    // Inna zakładka w aplikacji i powrót: ten sam stan, bez nowego startu pobierania.
    await openFromMenu(page, 'Tłumacz offline')
    await expect(controls).toBeHidden()
    await openFromMenu(page, 'Msza na żywo')
    await expect(controls).toHaveAttribute('data-state', 'downloading')
    await expect(page.getByTestId('model-download-pause')).toBeVisible()

    await page.getByTestId('model-download-pause').click()
    await expect(controls).toHaveAttribute('data-state', 'paused')
    const afterPause = modelRequests.length
    // Po pauzie worker nie ma już aktywnego pobierania; nawigacja daje czas na ewentualny ruch.
    await openFromMenu(page, 'Tłumacz offline')
    await openFromMenu(page, 'Msza na żywo')
    await expect(controls).toHaveAttribute('data-state', 'paused')
    expect(modelRequests.length).toBe(afterPause)

    await page.getByTestId('model-download-cancel').click()
    await page.getByTestId('model-download-cancel-confirm').click()
    await expect(controls).toBeHidden()
    await expect(page.getByTestId('live-mass-download-btn')).toBeVisible()
  })

  test('utrata sieci w trakcie: komunikat i przycisk Wznów', async ({ page, context }) => {
    // Żądanie modelu czeka, aż „wyłączymy” sieć, i wtedy się zrywa.
    let dropNetwork = (): void => undefined
    const offline = new Promise<void>((resolve) => (dropNetwork = resolve))
    await context.route(isModelHost, async (route) => {
      await offline
      await route.abort('internetdisconnected')
    })
    await page.goto('/msza')
    await page.getByTestId('live-mass-download-btn').click()
    const controls = page.getByTestId('model-download-live')
    await expect(controls).toHaveAttribute('data-state', 'downloading')
    await context.setOffline(true)
    dropNetwork()
    await expect(controls).toHaveAttribute('data-state', 'error')
    await expect(controls).toContainText('Brak internetu')
    await expect(page.getByTestId('model-download-resume')).toBeVisible()
  })
})

/**
 * Praca offline po pierwszej wizycie online (T-11, ADR-0005).
 *
 * Projekt `chromium-offline` (`serviceWorkers: 'allow'`). Dane osobowe
 * NIGDY nie trafiają do Cache Storage (NetworkOnly, P-03/ADR-0010).
 */
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'
import { goOffline, goOnline, waitForServiceWorker } from './helpers/offline'

// WebKit ma ograniczone wsparcie `setOffline` (T-11 § 8) — scenariusze
// offline działają na projektach chromium (`chromium`, `chromium-offline`).
test.skip(({ browserName }) => browserName === 'webkit', 'setOffline niewspierane na WebKit')

test.describe('offline', () => {
  test('powłoka i plan renderują się z cache po przełączeniu offline', async ({ page }) => {
    // Trasa /plan wymaga logowania (strażnik router/guards.ts) — gość ląduje
    // na /logowaniu (por. smoke.spec.ts), więc powłokę testujemy na koncie.
    await loginAs(page, uniqueEmail('e2e-offline-shell'))
    await page.goto('/plan')
    await expect(page.getByTestId('plan-title')).toBeVisible()
    await waitForServiceWorker(page)

    await goOffline(page)
    await page.reload()
    await expect(page.getByTestId('plan-title')).toBeVisible()
    await expect(page.getByTestId('network-offline-text')).toBeVisible()
    await goOnline(page)
  })

  test('przeglądany śpiewnik i nieotwierany wcześniej detal pieśni działają offline po reloadzie', async ({
    page,
  }) => {
    await page.goto('/spiewnik')
    const firstSong = page.locator('.q-page .q-list a.q-item[href^="/spiewnik/"]').first()
    await expect(firstSong).toBeVisible({ timeout: 15_000 })
    const songTitle = ((await firstSong.locator('.q-item__label').first().textContent()) ?? '').trim()
    expect(songTitle.length).toBeGreaterThan(0)
    await waitForServiceWorker(page)

    await goOffline(page)
    await page.reload()
    await expect(page.getByTestId('network-offline-text')).toBeVisible()
    const offlineSong = page.locator('.q-page .q-list a.q-item[href^="/spiewnik/"]').first()
    await expect(offlineSong).toBeVisible({ timeout: 15_000 })
    await offlineSong.click()
    await expect(page).toHaveURL(/\/spiewnik\/.+/)
    await expect(page.getByRole('heading', { name: songTitle })).toBeVisible({ timeout: 10_000 })
    await goOnline(page)
  })

  test('pieśń i modlitwa otwarte online są czytelne offline w tych samych miejscach, bez panelu', async ({
    page,
  }) => {
    // Wizyta online zapisuje treść automatycznie (ADR-0079) - bez przycisku i bez panelu.
    await page.goto('/spiewnik')
    const firstSong = page.locator('.q-page .q-list a.q-item[href^="/spiewnik/"]').first()
    await expect(firstSong).toBeVisible({ timeout: 15_000 })
    const songHref = (await firstSong.getAttribute('href')) ?? ''
    const songTitle = ((await firstSong.locator('.q-item__label').first().textContent()) ?? '').trim()
    await firstSong.click()
    await expect(page.getByRole('heading', { name: songTitle })).toBeVisible({ timeout: 10_000 })

    await page.goto('/modlitwy')
    const firstPrayer = page.locator('.q-page .q-list a.q-item[href^="/modlitwy/"]').first()
    await expect(firstPrayer).toBeVisible({ timeout: 15_000 })
    const prayerHref = (await firstPrayer.getAttribute('href')) ?? ''
    const prayerTitle = ((await firstPrayer.locator('.q-item__label').first().textContent()) ?? '').trim()
    await firstPrayer.click()
    await expect(page.getByRole('heading', { name: prayerTitle })).toBeVisible({ timeout: 10_000 })
    await waitForServiceWorker(page)

    await goOffline(page)
    await page.goto(songHref)
    await expect(page.getByRole('heading', { name: songTitle })).toBeVisible({ timeout: 10_000 })
    await page.goto(prayerHref)
    await expect(page.getByRole('heading', { name: prayerTitle })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('nav-zapisane-offline')).toHaveCount(0)

    // Przywrócenie sieci odświeża dane bez utraty treści.
    await goOnline(page)
    await page.goto(songHref)
    await expect(page.getByRole('heading', { name: songTitle })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('network-status-bar')).toBeHidden({ timeout: 15_000 })
  })

  test('świeża karta offline pokazuje czytelny komunikat, nie biały ekran', async ({ page, context }) => {
    // Najpierw instalacja SW i precache (online), potem nowa karta bez stanu
    // aplikacji — dokładnie scenariusz „otwieram link w terenie bez zasięgu".
    await page.goto('/plan')
    await waitForServiceWorker(page)

    const fresh = await context.newPage()
    const errors: string[] = []
    fresh.on('pageerror', (error) => errors.push(String(error)))

    await context.setOffline(true)
    await fresh.goto('/plan')
    await expect(fresh.getByTestId('network-offline-text')).toBeVisible()
    expect(errors.filter((message) => message.includes('Response.error'))).toEqual([])
    await context.setOffline(false)
  })

  test('dane osobowe nie są obecne w Cache Storage', async ({ page }) => {
    await page.goto('/plan')
    await waitForServiceWorker(page)
    const keys = await page.evaluate(async () => {
      const names = await caches.keys()
      const entries: string[] = []
      for (const name of names) {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) entries.push(request.url)
      }
      return entries
    })
    expect(keys.filter((url) => url.includes('/api/collections/participants/'))).toEqual([])
  })
})

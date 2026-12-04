/**
 * #251: wylogowanie panelu czyści cache API w Cache Storage.
 *
 * Sesję wystawiamy syntetycznym JWT w localStorage, więc test nie potrzebuje
 * konta ani API. Żądania `/api/**` dostają pustą listę, żeby widok panelu
 * nie zależał od danych z serwera.
 */
import { expect, test } from '@playwright/test'

const ADMIN_TOKEN_KEY = 'ordynariat:admin:token'
const WEB_TOKEN_KEY = 'ordynariat:web:token'
const API_CACHE_PREFIX = 'ordynariat-api-'

const ADMIN_USER = {
  id: 'e2e-admin',
  email: 'admin@example.com',
  role: 'admin',
  consentMarketing: false,
}

const base64url = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Niepodpisany JWT z rolą admin i godziną ważności - dość, by store odtworzył sesję. */
const syntheticAdminToken = (): string => {
  const exp = Math.floor(Date.now() / 1000) + 3600
  return [
    base64url({ alg: 'HS256', typ: 'JWT' }),
    base64url({ id: 'e2e-admin', role: 'admin', exp }),
    'e2e-sig',
  ].join('.')
}

test.describe('panel: wylogowanie czyści cache API', () => {
  test('usuwa ordynariat-api-*, zostawia precache, fonty i sesję pielgrzyma', async ({ page }) => {
    await page.route('**/api/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ page: 1, perPage: 30, totalItems: 0, totalPages: 0, items: [] }),
      })
    })

    await page.goto('/admin/logowanie')

    await page.evaluate(
      ({ token, user, adminTokenKey, webTokenKey }) => {
        localStorage.setItem(adminTokenKey, token)
        localStorage.setItem('ordynariat:admin:user', user)
        localStorage.setItem(webTokenKey, 'pilgrim-token-preserved')
      },
      {
        token: syntheticAdminToken(),
        user: JSON.stringify(ADMIN_USER),
        adminTokenKey: ADMIN_TOKEN_KEY,
        webTokenKey: WEB_TOKEN_KEY,
      },
    )

    await page.evaluate(async () => {
      const names = ['ordynariat-api-v1', 'ordynariat-api-v2', 'ordynariat-fonts-v1', 'workbox-precache-v2']
      for (const name of names) {
        const cache = await caches.open(name)
        await cache.put('/_e2e-dummy', new Response('ok'))
      }
    })

    const initialKeys = await page.evaluate(() => caches.keys())
    expect(initialKeys).toContain('ordynariat-api-v1')
    expect(initialKeys).toContain('ordynariat-api-v2')

    await page.goto('/admin/pielgrzymki')
    await expect(page.getByTestId('admin-shell')).toBeVisible()

    const logoutButton = page.getByTestId('admin-logout')
    if (!(await logoutButton.isVisible())) {
      await page.getByRole('button', { name: 'Otwórz menu' }).click()
      await expect(logoutButton).toBeVisible()
    }
    await logoutButton.click()

    await expect(page).toHaveURL(/\/admin\/logowanie/)

    await expect.poll(async () => page.evaluate(() => caches.keys())).not.toContain('ordynariat-api-v1')
    await expect
      .poll(async () =>
        page.evaluate(
          (prefix) => caches.keys().then((keys) => keys.some((key) => key.startsWith(prefix))),
          API_CACHE_PREFIX,
        ),
      )
      .toBe(false)

    const finalKeys = await page.evaluate(() => caches.keys())
    expect(finalKeys.filter((key) => key.startsWith(API_CACHE_PREFIX))).toEqual([])
    expect(finalKeys).toContain('ordynariat-fonts-v1')
    expect(finalKeys).toContain('workbox-precache-v2')

    const storage = await page.evaluate(
      ({ adminTokenKey, webTokenKey }) => ({
        admin: localStorage.getItem(adminTokenKey),
        pilgrim: localStorage.getItem(webTokenKey),
      }),
      { adminTokenKey: ADMIN_TOKEN_KEY, webTokenKey: WEB_TOKEN_KEY },
    )
    expect(storage.admin).toBeNull()
    expect(storage.pilgrim).toBe('pilgrim-token-preserved')
  })
})

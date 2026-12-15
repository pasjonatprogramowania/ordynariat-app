/**
 * Mapa po przeładowaniu i bezpośrednim wejściu na /mapa (#295).
 *
 * Test odtwarza warunek błędu: widok /mapa jest zamontowany, zanim sesja
 * jest gotowa (odpowiedź auth-refresh jest wstrzymana przez page.route).
 * Po odtworzeniu sesji Leaflet musi zainicjalizować mapę wraz z markerami,
 * a reload i deep-link nie mogą zostawić pustego kontenera.
 * API jest mockowane na poziomie tras, żeby scenariusz nie zależał od seeda.
 */
import { expect, test, type Page } from '@playwright/test'

const PILGRIMAGE = {
  id: 'p1',
  name: 'Pielgrzymka testowa',
  slug: 'pielgrzymka-testowa',
  edition: 2026,
  start_date: '2026-08-15 06:00:00.000Z',
  end_date: '2026-08-20 18:00:00.000Z',
  status: 'published',
  enrollment_open: true,
  collect_pesel: false,
  retention_months: 12,
}

const MAP_POINT = {
  id: 'mp1',
  pilgrimage: 'p1',
  name: 'Kaplica testowa',
  description: 'Punkt testowy na mapie.',
  lat: 52.2297,
  lng: 21.0122,
  category: 'sanktuarium',
  is_published: true,
}

const USER_RECORD = {
  id: 'u1',
  email: 'map-reload@example.com',
  role: 'user',
  verified: true,
  consent_marketing: false,
}

const json = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(data),
})

const list = (items: unknown[]) =>
  json({ page: 1, perPage: 50, totalItems: items.length, totalPages: 1, items })

const testToken = (): string => {
  const payload = Buffer.from(
    JSON.stringify({ id: 'u1', role: 'user', exp: Math.floor(Date.now() / 1000) + 30 * 86_400 }),
  ).toString('base64url')
  return `e2e.${payload}.sig`
}

/** Dostęp do routera i Pinii przez root aplikacji - tylko do symulacji późnej sesji. */
interface TestApp {
  config: {
    globalProperties: {
      $router?: {
        getRoutes(): Array<{ name?: unknown; meta: { requiresAuth?: boolean } }>
        push(path: string): Promise<unknown>
      }
    }
  }
}

interface TestPinia {
  _s: Map<string, { refresh?: () => Promise<unknown> }>
}

const mockMapApi = async (
  page: Page,
  options: { token: string; refreshGate?: Promise<void>; onRefresh?: () => void },
): Promise<void> => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/collections/users/auth-refresh') {
      options.onRefresh?.()
      if (options.refreshGate) await options.refreshGate
      return route.fulfill(json({ token: options.token, record: USER_RECORD }))
    }
    if (path === '/api/collections/users/records/u1') {
      return route.fulfill(json(USER_RECORD))
    }
    if (path === '/api/collections/pilgrimages/records') {
      return route.fulfill(list([PILGRIMAGE]))
    }
    if (path === '/api/collections/map_points/records') {
      return route.fulfill(list([MAP_POINT]))
    }
    if (path.startsWith('/api/collections/')) {
      return route.fulfill(list([]))
    }
    return route.fulfill(json({}))
  })
}

test.describe('Mapa po reloadzie i deep-linku (#295)', () => {
  test('mapa zamontowana przed odtworzeniem sesji inicjalizuje Leaflet i markery', async ({ page }) => {
    let releaseRefresh: () => void = () => undefined
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    let refreshStarted = false
    await mockMapApi(page, {
      token: testToken(),
      refreshGate,
      onRefresh: () => {
        refreshStarted = true
      },
    })

    await page.goto('/logowanie')
    await expect(page.getByTestId('login-email-input')).toBeVisible()

    // Symulujemy dawny stan: /mapa montuje się, zanim sesja jest gotowa.
    // W normalnym starcie strażnik trasy odsyła gościa na logowanie, więc
    // na czas testu wyłączamy requiresAuth tylko dla tej trasy.
    await page.evaluate(async () => {
      const root = document.getElementById('app') as (HTMLElement & { __vue_app__?: TestApp }) | null
      const app = root?.__vue_app__
      const router = app?.config.globalProperties.$router
      const mapRoute = router?.getRoutes().find((route) => route.name === 'mapa')
      if (!router || !mapRoute) throw new Error('Brak routera lub trasy /mapa')
      mapRoute.meta.requiresAuth = false
      await router.push('/mapa')
    })
    await expect(page).toHaveURL(/\/mapa$/)
    await expect(page.getByText('Zaloguj się, aby zobaczyć mapę pielgrzymki.')).toBeVisible()
    await expect(page.getByTestId('map-canvas')).toHaveCount(0)

    // Odpowiedź auth-refresh jest wstrzymana - mapa czeka na odtworzenie sesji.
    await page.evaluate(() => {
      const root = document.getElementById('app') as (HTMLElement & { __vue_app__?: TestApp }) | null
      const app = root?.__vue_app__
      const pinia = (app?.config.globalProperties as { $pinia?: TestPinia } | undefined)?.$pinia
      const session = pinia?._s.get('session')
      if (!session?.refresh) throw new Error('Brak store sesji')
      void session.refresh()
    })
    await expect.poll(() => refreshStarted).toBe(true)
    await expect(page.getByTestId('map-canvas')).toHaveCount(0)
    releaseRefresh()

    const canvas = page.getByTestId('map-canvas')
    await expect(canvas).toBeVisible()
    await expect(canvas).toHaveClass(/leaflet-container/)
    await expect(canvas.locator('.leaflet-control-zoom')).toBeVisible()
    const marker = canvas.locator('.leaflet-marker-icon[title="Kaplica testowa"]')
    await expect(marker).toBeVisible()

    // Deep-link po reloadzie: session z localStorage, mapa i markery od razu.
    await page.reload()
    await expect(canvas).toHaveClass(/leaflet-container/)
    await expect(canvas.locator('.leaflet-control-zoom')).toBeVisible()
    await expect(canvas.locator('.leaflet-marker-icon[title="Kaplica testowa"]')).toBeVisible()
  })
})

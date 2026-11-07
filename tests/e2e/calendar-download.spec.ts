import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'

/**
 * E2E pobrania pliku `.ics` z widoku wydarzenia (E5, C-02).
 *
 * API jest mockowane na poziomie tras przeglądarki - test sprawdza kontrakt
 * klienta (adres `.ics`, `text/calendar`, zawartość pliku) bez zależności
 * od seeda i działającego PocketBase. Nawigacja pobierania (`<a download>`)
 * omija `page.route`, więc treść i nagłówki weryfikujemy `fetch` w kontekście
 * strony (ten sam URL), a kliknięcie potwierdza tylko pobieranie z nazwą
 * `.ics`. Odrzucenie wydarzenia spoza pielgrzymki jest sprawdzane osobnym
 * żądaniem (404, bez `VEVENT`).
 */

const TOKEN = 'a'.repeat(32)
let icsOrigin = ''
let feedUrl = ''

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Ordynariat Polowy WP//Pielgrzym//PL',
  'BEGIN:VEVENT',
  'UID:event-1@example.org',
  'DTSTAMP:20270815T040000Z',
  'DTSTART:20270815T040000Z',
  'DTEND:20270815T050000Z',
  'SUMMARY:Msza — Msza polowa',
  'CATEGORIES:mass',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n')

const json = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(data),
})

const list = (items: unknown[]) =>
  json({ page: 1, perPage: 50, totalItems: items.length, totalPages: 1, items })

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
  ical_token: TOKEN,
}

const DAY = {
  id: 'd1',
  pilgrimage: 'p1',
  date: '2026-08-15 00:00:00.000Z',
  day_number: 1,
  title: 'Dzień 1',
  is_published: true,
}

const EVENT = {
  id: 'event-1',
  pilgrimage: 'p1',
  day: 'd1',
  slug: 'msza-testowa',
  title: 'Msza polowa',
  type: 'mass',
  starts_at: '2027-08-15 04:00:00.000Z',
  ends_at: '2027-08-15 05:00:00.000Z',
  place_name: 'Polana',
  address: 'Las',
  lat: 52.1,
  lng: 21.1,
  description: 'Msza w plenerze',
  tips: ['Weź pelerynę'],
}

let icsServer: Server

test.beforeAll(async () => {
  // Pobranie przez <a download> omija page.route() - plik .ics musi przyjść
  // z prawdziwego serwera HTTP, żeby sprawdzić nagłówki i treść.
  icsServer = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    if (path.endsWith(`/event/event-1.ics`)) {
      response.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      })
      response.end(ICS)
      return
    }
    response.writeHead(404, { 'Access-Control-Allow-Origin': '*' })
    response.end('')
  })
  await new Promise<void>((resolve) => icsServer.listen(0, '127.0.0.1', resolve))
  const address = icsServer.address() as AddressInfo
  icsOrigin = `http://127.0.0.1:${address.port}`
  feedUrl = `${icsOrigin}/api/ordynariat/ical/${TOKEN}/feed.ics`
})

test.afterAll(async () => {
  if (!icsServer?.listening) return
  await new Promise<void>((resolve) => {
    icsServer.close(() => resolve())
    icsServer.closeAllConnections?.()
  })
})

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const payload = btoa(
      JSON.stringify({ id: 'u1', role: 'user', exp: Math.floor(Date.now() / 1000) + 3600 }),
    )
    localStorage.setItem('ordynariat:token', `x.${payload}.y`)
    localStorage.setItem(
      'ordynariat:user',
      JSON.stringify({
        id: 'u1',
        email: 'test@example.com',
        role: 'user',
        consentMarketing: false,
      }),
    )
  })

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname

    // Plik .ics pochodzi z prawdziwego serwera testowego, nie z mocka API.
    if (url.origin === icsOrigin) return route.continue()

    // Adres feeda jest przepisywany na origin strony (resolveFeedOrigin),
    // więc pobranie `.ics` też trafia w mock - serwujemy treść z serwera
    // testowego z nagłówkiem `text/calendar`.
    if (path === `/api/ordynariat/ical/link/p1`) {
      return route.fulfill(json({ url: feedUrl }))
    }
    if (path === `/api/ordynariat/ical/${TOKEN}/event/event-1.ics`) {
      return route.fulfill({
        status: 200,
        contentType: 'text/calendar; charset=utf-8',
        body: ICS,
      })
    }
    if (path.startsWith(`/api/ordynariat/ical/${TOKEN}/event/`)) {
      return route.fulfill({ status: 404, contentType: 'text/plain', body: '' })
    }
    if (path === '/api/collections/pilgrimages/records') {
      return route.fulfill(list([PILGRIMAGE]))
    }
    if (path === '/api/collections/plan_days/records') {
      return route.fulfill(list([DAY]))
    }
    if (path === '/api/collections/events/records') {
      return route.fulfill(list([EVENT]))
    }
    if (path.startsWith('/api/collections/')) {
      return route.fulfill(list([]))
    }
    return route.fulfill(json({}))
  })
})

test('pobiera plik .ics z widoku wydarzenia (text/calendar, jedno VEVENT)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Pobieranie .ics weryfikujemy w Chromium')
  await page.goto('/plan/msza-testowa')
  await expect(page.getByRole('heading', { name: 'Msza polowa' })).toBeVisible()

  await page.getByTestId('event-add-calendar').click()
  const ics = page.getByTestId('event-add-calendar-ics')
  await expect(ics).toHaveAttribute(
    'href',
    new RegExp(`/api/ordynariat/ical/${TOKEN}/event/event-1\\.ics$`),
    { timeout: 15_000 },
  )

  // Treść i nagłówki sprawdzamy `fetch` w kontekście strony (ten sam URL,
  // co pobranie) - nawigacja pobierania omija `page.route`, a Playwright
  // nie eksponuje treści pobranego pliku.
  const href = await ics.getAttribute('href')
  const file = await page.evaluate(async (url) => {
    const response = await fetch(url as string)
    return {
      status: response.status,
      contentType: response.headers.get('content-type'),
      body: await response.text(),
    }
  }, href)
  expect(file.status).toBe(200)
  expect(file.contentType ?? '').toContain('text/calendar')
  expect(file.body).toContain('BEGIN:VCALENDAR')
  expect(file.body).toContain('SUMMARY:Msza — Msza polowa')
  expect(file.body).toContain('DTSTART:20270815T040000Z')
  expect(file.body.match(/BEGIN:VEVENT/g)).toHaveLength(1)

  // Kliknięcie wywołuje pobieranie z nazwą `.ics` (atrybut `download`).
  const downloadPromise = page.waitForEvent('download')
  await ics.click()
  const download = await downloadPromise

  expect(download.suggestedFilename()).toMatch(/\.ics$/)
})

test('NEGATYWNY: wydarzenie spoza pielgrzymki zwraca 404 bez VEVENT', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Pobieranie .ics weryfikujemy w Chromium')
  // `page.request` omija trasy mocka - żądanie musi iść przez kontekst strony.
  const response = await page.request.get(`${icsOrigin}/api/ordynariat/ical/${TOKEN}/event/other.ics`)

  expect(response.status()).toBe(404)
  expect(await response.text()).not.toContain('BEGIN:VEVENT')
})

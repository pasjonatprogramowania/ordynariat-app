/**
 * Plan pielgrzymki: zdjęcie wydarzenia (ADR-0102, issue #574).
 *
 * Pełny przepływ na prawdziwym stosie: upload w panelu → zapis → odświeżenie →
 * widok pielgrzyma `/plan/:slug` → obraz faktycznie wczytany (`naturalWidth > 0`,
 * HTTP 200), a wydarzenie bez zdjęcia nie renderuje `img` ani pustej ramki.
 *
 * Wymaga pełnego stosu (Caddy + API) i konta `E2E_ADMIN_EMAIL`. Obraz PNG
 * generujemy w pamięci - żadnej binarki w repo. Wszystko, co test tworzy,
 * jest usuwane w `finally` (także przy failu).
 */
import { expect, test, type Page } from '@playwright/test'
import { apiLogin, findPilgrimageId, restoreSession, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_BASE = (process.env.E2E_ADMIN_URL ?? '/admin').replace(/\/$/, '')
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'

test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
test.skip(process.env.E2E_DEV_SERVER === '1', 'zdjęcie planu wymaga pełnego stosu (panel pod /admin/)')

/** 1x1 PNG - poprawny obraz wygenerowany w pamięci. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

let session: TestSession
let pilgrimageId = ''
const headers = () => ({ Authorization: session.token })

const json = async <T>(response: { json: () => Promise<unknown> }): Promise<T> => (await response.json()) as T

/** Kontekst pielgrzymki panelu - trasy robocze wymagają aktywnego wyboru. */
const seedAdminContext = async (page: Page): Promise<void> => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    'ordynariat:admin:pilgrimage',
    JSON.stringify({ id: pilgrimageId, name: 'E2E', selectedAt: new Date().toISOString() }),
  ] as const)
}

/** Sesja pielgrzyma w przeglądarce (klucze `SessionStore` przestrzeni web). */
const seedWebSession = async (
  page: Page,
  auth: { token: string; user: { id: string; email: string; role: string } },
  record: Record<string, unknown>,
): Promise<void> => {
  await page.addInitScript(
    ([token, user, pgId]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', pgId)
    },
    [
      auth.token,
      JSON.stringify({
        id: record.id,
        email: record.email,
        role: record.role,
        name: record.name || '',
        isSuperadmin: Boolean(record.is_superadmin),
        assignedPilgrimage: record.assigned_pilgrimage || '',
        guardianGroup: record.guardian_group || '',
        demoAllPilgrimages: Boolean(record.demo_all_pilgrimages),
      }),
      pilgrimageId,
    ] as const,
  )
}

test.beforeAll(async ({ request }, testInfo) => {
  if (!ADMIN_EMAIL || testInfo.project.name !== 'chromium') return
  test.setTimeout(180_000)
  session = await apiLogin(request, ADMIN_EMAIL)
  const me = await json<{ assigned_pilgrimage?: string; is_superadmin?: boolean }>(
    await request.get(`/api/collections/users/records/${session.user.id}`, { headers: headers() }),
  )
  pilgrimageId =
    me.assigned_pilgrimage ||
    (me.is_superadmin === true ? await findPilgrimageId(request, PILGRIMAGE_SLUG) : '')
})

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'chromium',
    'limit OTP 1 kod/60 s - scenariusz logujemy raz na przebieg',
  )
  if (!ADMIN_EMAIL) return
  await restoreSession(page, session)
  await seedAdminContext(page)
})

test('zdjęcie wydarzenia: upload w panelu → widok pielgrzyma → obraz wczytany (ADR-0102)', async ({
  page,
  request,
}) => {
  test.skip(!pilgrimageId, 'konto E2E_ADMIN_EMAIL nie ma przypisanej pielgrzymki')
  test.slow()

  const stamp = Date.now()
  const title = `E2E Plan Photo ${stamp}`
  const eventIds: string[] = []
  let dayId = ''
  let pilgrimUserId = ''

  const consoleErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error)))

  try {
    // 1. Dzień planu przez API - test nie zależy od stanu seeda.
    const dayNumber = 800 + (stamp % 100)
    const dayResponse = await request.post('/api/collections/plan_days/records', {
      headers: headers(),
      data: {
        pilgrimage: pilgrimageId,
        date: '2026-08-15 06:00:00.000Z',
        day_number: dayNumber,
        is_published: true,
      },
    })
    expect(dayResponse.ok(), await dayResponse.text()).toBe(true)
    dayId = (await json<{ id: string }>(dayResponse)).id

    // 2. Dodanie wydarzenia ze zdjęciem w panelu.
    await page.goto(`${ADMIN_BASE}/plan`)
    await expect(page.getByTestId('admin-shell')).toBeVisible()
    const dayCard = page.getByTestId(`admin-plan-day-${dayNumber}`)
    await expect(dayCard).toBeVisible()
    await dayCard.getByTestId('admin-plan-add-event').click()

    const form = page.getByTestId('admin-event-form')
    await expect(form).toBeVisible()
    await form.locator('input').first().fill(title)
    await form.locator('input[type="time"]').first().fill('08:00')
    // QFile ma inheritAttrs: false - data-testid trafia na sam natywny <input type="file">.
    await page
      .getByTestId('admin-event-image')
      .setInputFiles({ name: 'plan-e2e.png', mimeType: 'image/png', buffer: PNG })

    const saved = page.waitForResponse(
      (response) =>
        response.url().includes('/api/collections/events/records') && response.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'Zapisz' }).click()
    expect((await saved).status()).toBe(200)

    // 3. Rekord naprawdę ma plik (nie tylko UI pokazało nazwę).
    const listResponse = await request.get('/api/collections/events/records', {
      headers: headers(),
      params: { filter: `title = "${title}"` },
    })
    expect(listResponse.ok()).toBe(true)
    const list = await json<{ items: Array<{ id: string; slug: string; image?: string }> }>(listResponse)
    const event = list.items[0]
    if (!event) throw new Error('wydarzenie nie zapisało się przez API')
    expect(event.image, 'pole image ma nazwę pliku').toBeTruthy()
    eventIds.push(event.id)

    // 4. Miniatura widoczna w wierszu planu w panelu (po odświeżeniu listy).
    await expect(dayCard.getByTestId('admin-plan-event-image').first()).toBeVisible()

    // 5. Kontrola: wydarzenie bez zdjęcia (przez API) nie może pokazać ramki.
    const noImageSlug = `e2e-plan-noimg-${stamp.toString(36)}`
    const noImageResponse = await request.post('/api/collections/events/records', {
      headers: headers(),
      data: {
        pilgrimage: pilgrimageId,
        day: dayId,
        slug: noImageSlug,
        title: `E2E Plan No Image ${stamp}`,
        type: 'other',
        starts_at: '2026-08-15 09:00:00.000Z',
      },
    })
    expect(noImageResponse.ok(), await noImageResponse.text()).toBe(true)
    eventIds.push((await json<{ id: string }>(noImageResponse)).id)

    // 6. Pielgrzym przypisany do pielgrzymki widzi obraz w szczegółach wydarzenia.
    const pilgrimEmail = uniqueEmail('e2e-plan-image')
    const pilgrim = await apiLogin(request, pilgrimEmail)
    pilgrimUserId = pilgrim.user.id
    const assigned = await request.patch(`/api/collections/users/records/${pilgrimUserId}`, {
      headers: headers(),
      data: { assigned_pilgrimage: pilgrimageId },
    })
    expect(assigned.ok(), 'admin przypisuje pielgrzyma').toBe(true)
    const pilgrimRecord = await json<Record<string, unknown>>(
      await request.get(`/api/collections/users/records/${pilgrimUserId}`, { headers: headers() }),
    )
    await seedWebSession(page, pilgrim, pilgrimRecord)

    const imageResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/files/events/') && response.request().resourceType() === 'image',
    )
    await page.goto(`/plan/${event.slug}`)
    expect((await imageResponse).status(), 'plik zdjęcia serwowany').toBe(200)

    const img = page.getByTestId('event-image').locator('img')
    await expect(img).toBeVisible()
    await expect
      .poll(async () =>
        img.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0),
      )
      .toBe(true)

    // 7. Telefony z AGENTS.md § 14: brak poziomego przewijania przy 390 i 360 px.
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 360, height: 640 },
    ]) {
      await page.setViewportSize(viewport)
      await page.goto(`/plan/${event.slug}`)
      await expect(page.getByTestId('event-image')).toBeVisible()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      )
      expect(overflow, `poziomy scroll przy ${viewport.width}px`).toBe(false)
    }

    // 8. Wydarzenie bez zdjęcia: brak `img` i brak pustej ramki.
    await page.goto(`/plan/${noImageSlug}`)
    await expect(page.getByTestId('event-image')).toHaveCount(0)

    expect(consoleErrors, `błędy w konsoli:\n${consoleErrors.join('\n')}`).toEqual([])
  } finally {
    for (const id of eventIds) {
      await request.delete(`/api/collections/events/records/${id}`, { headers: headers() }).catch(() => {})
    }
    if (dayId) {
      await request
        .delete(`/api/collections/plan_days/records/${dayId}`, { headers: headers() })
        .catch(() => {})
    }
    if (pilgrimUserId) {
      await request
        .delete(`/api/collections/users/records/${pilgrimUserId}`, { headers: headers() })
        .catch(() => {})
    }
  }
})

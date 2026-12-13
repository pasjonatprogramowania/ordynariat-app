/**
 * Nagrania (ADR-0069): upload w panelu → konwersja workera → odtwarzanie → pobranie offline.
 *
 * Wymaga pełnego stosu (Caddy + API + media-worker) i konta `E2E_ADMIN_EMAIL`.
 * Plik wejściowy generujemy w teście (WAV z ciszą) — ADR-0069 nie trzyma
 * dużego fixture'a audio w repo.
 */
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test'
import { apiLogin, findPilgrimageId, restoreSession, uniqueEmail, type TestSession } from './helpers/auth'
import { goOffline, goOnline, waitForServiceWorker } from './helpers/offline'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'

test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
test.skip(process.env.E2E_DEV_SERVER === '1', 'nagrania wymagają pełnego stosu (admin pod /admin/)')

let session: TestSession
let pilgrimageId = ''

const json = async <T>(response: APIResponse): Promise<T> => (await response).json() as Promise<T>
const auth = () => ({ Authorization: session.token })

/** Minimalny WAV (8 kHz, mono, 16 bit) z ciszą - poprawny dla ffmpeg i PocketBase. */
function wavBytes(seconds = 2): Buffer {
  const rate = 8000
  const dataSize = rate * seconds * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  return buffer
}

const findRecording = async (request: APIRequestContext, title: string) => {
  const response = await request.get('/api/collections/recordings/records', {
    params: { filter: `title = "${title}"` },
    headers: auth(),
  })
  const body = await json<{ items?: Array<Record<string, unknown>> }>(response)
  return body.items?.[0]
}

test.beforeAll(async ({ request }, testInfo) => {
  if (!ADMIN_EMAIL || testInfo.project.name !== 'chromium') return
  test.setTimeout(180_000)
  session = await apiLogin(request, ADMIN_EMAIL)
  const me = await json<{ assigned_pilgrimage?: string; is_superadmin?: boolean }>(
    await request.get(`/api/collections/users/records/${session.user.id}`, { headers: auth() }),
  )
  const recordedPilgrimage =
    me.assigned_pilgrimage ||
    (me.is_superadmin === true ? await findPilgrimageId(request, PILGRIMAGE_SLUG) : '')
  // Superadmin bez przypisania potrzebuje istniejącej pielgrzymki; zwykły admin
  // bez przypisania nie może tworzyć treści (reguły kolekcji).
  pilgrimageId = recordedPilgrimage ?? ''
})

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'upload panelu i offline: tylko Chromium')
  if (!ADMIN_EMAIL) return
  await restoreSession(page, session)
  await page.addInitScript(
    (stored) => {
      localStorage.setItem('ordynariat:admin:pilgrimage', stored)
    },
    JSON.stringify({ id: pilgrimageId, name: 'E2E', selectedAt: new Date().toISOString() }),
  )
})

test('upload w panelu → konwersja → odtwarzanie i pobranie offline', async ({ page, request }) => {
  test.skip(!pilgrimageId, 'konto E2E_ADMIN_EMAIL nie ma przypisanej pielgrzymki')
  test.slow()
  const stamp = Date.now()
  const categoryName = `E2E Nagrania ${stamp}`
  const title = `e2e-stacja-${stamp}`

  await page.goto('/admin/nagrania')
  await expect(page.getByTestId('admin-recordings-page')).toBeVisible()

  // 1. Kategoria przez UI.
  await page.getByTestId('admin-recording-category-add').click()
  await page.getByTestId('admin-recording-category-name').fill(categoryName)
  await page.getByTestId('admin-recording-category-save').click()
  const categoryRow = page.getByTestId('admin-recording-categories').getByText(categoryName, { exact: true })
  await expect(categoryRow).toBeVisible({ timeout: 10_000 })
  await categoryRow.click()

  // 2. Upload pliku; 400 z walidacji kolekcji (np. brak statusu) wywala ten krok.
  const created = page.waitForResponse(
    (response) =>
      response.url().includes('/api/collections/recordings/records') &&
      response.request().method() === 'POST',
  )
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: `${title}.wav`, mimeType: 'audio/wav', buffer: wavBytes(2) })
  await page.getByTestId('admin-recordings-upload').click()
  expect((await created).status()).toBe(200)

  // 3. Worker kończy konwersję; rekord ma plik i metadane.
  await expect
    // Worker restartuje się sam po serii błędów połączenia (~15–20 s), potem
    // konwersja trwa kilka sekund — 120 s pokrywa ten scenariusz z zapasem.
    .poll(async () => (await findRecording(request, title))?.status, { timeout: 120_000 })
    .toBe('ready')
  const recording = await findRecording(request, title)
  expect(recording?.audio).toBeTruthy()
  expect(Number(recording?.duration_s)).toBeGreaterThan(1.5)
  expect(Number(recording?.duration_s)).toBeLessThan(2.5)
  expect(Number(recording?.size_bytes)).toBeGreaterThan(0)
  const recordingId = String(recording?.id)

  // 4. Faststart: moov przed mdat w pierwszych kilobajtach pliku (Range 206).
  const audioPath = `/api/files/recordings/${recordingId}/${String(recording?.audio)}`
  const head = await request.get(audioPath, { headers: { Range: 'bytes=0-511', ...auth() } })
  expect(head.status()).toBe(206)
  const boxes = Buffer.from(await head.body()).toString('latin1')
  const moov = boxes.indexOf('moov')
  const mdat = boxes.indexOf('mdat')
  expect(moov).toBeGreaterThan(0)
  if (mdat >= 0) expect(moov).toBeLessThan(mdat)

  // 5. Pielgrzym przypisany do tej pielgrzymki widzi i odtwarza nagranie.
  const pilgrimEmail = uniqueEmail('e2e-recordings')
  const pilgrim = await apiLogin(request, pilgrimEmail)
  const users = await json<{ items?: Array<{ id?: string }> }>(
    await request.get('/api/collections/users/records', {
      params: { filter: `email = "${pilgrimEmail}"` },
      headers: auth(),
    }),
  )
  const pilgrimId = users.items?.[0]?.id
  expect(pilgrimId, 'konto pielgrzyma istnieje').toBeTruthy()
  const assigned = await request.patch(`/api/collections/users/records/${pilgrimId}`, {
    headers: auth(),
    data: { assigned_pilgrimage: pilgrimageId },
  })
  expect(assigned.ok(), 'admin przypisuje pielgrzyma do swojej pielgrzymki').toBe(true)

  await page.addInitScript(
    ([token, user, id]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', id)
    },
    [pilgrim.token, JSON.stringify(pilgrim.user), pilgrimageId] as const,
  )
  await page.goto('/nagrania')
  const item = page.getByTestId(/^recording-item-/).filter({ hasText: title })
  await expect(item).toBeVisible({ timeout: 15_000 })
  await item.getByTestId('recording-play').click()
  await expect(page.getByTestId('recording-toggle')).toHaveAttribute('aria-label', 'Pauza')
  await expect
    .poll(async () => (await page.getByTestId('recording-time').textContent()) ?? '', { timeout: 15_000 })
    .not.toMatch(/^0:00\s*\//)
  await page.getByTestId('recording-toggle').click()

  // 6. Pobranie całej kategorii i wpis w Cache Storage.
  const categorySection = page
    .locator('[data-testid^="recording-category-"]')
    .filter({ hasText: categoryName })
    .first()
  await categorySection.locator('[data-testid^="recording-category-download-"]').click()
  await expect(item.getByTestId('recording-offline')).toBeVisible({ timeout: 30_000 })
  const cached = await page.evaluate(async () => {
    const cache = await caches.open('recordings-audio')
    return (await cache.keys()).map((key) => new URL(key.url).pathname)
  })
  expect(cached.some((path) => path.startsWith('/api/files/recordings/'))).toBe(true)

  // 7. Offline: lista z cache aplikacji i odtwarzanie z cache SW (RangeRequestsPlugin).
  await waitForServiceWorker(page)
  await goOffline(page)
  await page.reload()
  const offlineItem = page.getByTestId(/^recording-item-/).filter({ hasText: title })
  await expect(offlineItem).toBeVisible({ timeout: 15_000 })
  await offlineItem.getByTestId('recording-play').click()
  await expect(page.getByTestId('recording-toggle')).toHaveAttribute('aria-label', 'Pauza')
  await expect
    .poll(async () => (await page.getByTestId('recording-time').textContent()) ?? '', { timeout: 15_000 })
    .not.toMatch(/^0:00\s*\//)
  await goOnline(page)

  // 8. Sprzątanie: rekord, potem kategoria (relacja nie kaskaduje).
  const categories = await json<{ items?: Array<{ id?: string }> }>(
    await request.get('/api/collections/recording_categories/records', {
      params: { filter: `name = "${categoryName}"` },
      headers: auth(),
    }),
  )
  const categoryId = categories.items?.[0]?.id
  expect(
    (await request.delete(`/api/collections/recordings/records/${recordingId}`, { headers: auth() })).ok(),
  ).toBe(true)
  if (categoryId) {
    expect(
      (
        await request.delete(`/api/collections/recording_categories/records/${categoryId}`, {
          headers: auth(),
        })
      ).ok(),
    ).toBe(true)
  }
})

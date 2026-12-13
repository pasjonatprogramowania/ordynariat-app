// Dysk (ADR-0068, issue #360): link do zasobu zewnętrznego widoczny tylko dla swojej grupy.
// Scenariusz użytkownika: organizator dodaje link dla grupy A w panelu → uczestnik grupy A
// widzi go w Dysku i kopiuje (potwierdzenie na górze ekranu, schowek) → uczestnik grupy B
// nie widzi go wcale. Wymaga stosu z CI (docker compose) i `E2E_ADMIN_EMAIL` z rolą admin.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const SUFFIX = `${Date.now()}`
const LINK_DESCRIPTION = `E2E nuty grupy A ${SUFFIX}`
const LINK_URL = `https://drive.google.com/drive/folders/e2e-${SUFFIX}`
const GROUP_A_NAME = `E2E grupa A ${SUFFIX}`
const GROUP_B_NAME = `E2E grupa B ${SUFFIX}`

interface Pilgrimage {
  id: string
  name: string
}

let admin: TestSession
let pilgrimage: Pilgrimage
let groupAId = ''
let groupBId = ''
let pilgrimA: TestSession
let pilgrimB: TestSession

const createRecord = async (
  request: APIRequestContext,
  headers: Record<string, string>,
  collection: string,
  data: Record<string, unknown>,
): Promise<string> => {
  const response = await request.post(`/api/collections/${collection}/records`, { headers, data })
  if (!response.ok()) throw new Error(`${collection}: ${response.status()} ${await response.text()}`)
  return ((await response.json()) as { id: string }).id
}

/**
 * Organizator przypisuje uczestnika do pielgrzymki (rola `user` + `assigned_pilgrimage`).
 * Bez tego reguły odczytu `drive_links` odmawiają, nawet gdy uczestnik jest w grupie.
 */
const assignPilgrim = async (
  request: APIRequestContext,
  headers: Record<string, string>,
  session: TestSession,
): Promise<void> => {
  const response = await request.patch(`/api/collections/users/records/${session.user.id}`, {
    headers,
    data: { role: 'user', assigned_pilgrimage: pilgrimage.id },
  })
  if (!response.ok()) throw new Error(`users PATCH: ${response.status()} ${await response.text()}`)
}

const participantData = (session: TestSession, groupId: string): Record<string, unknown> => ({
  user: session.user.id,
  pilgrimage: pilgrimage.id,
  group: groupId,
  first_name: 'Jan',
  last_name: 'Testowy',
  email: uniqueEmail('e2e-dysk-uczestnik'),
  phone: '600100200',
  consent_processing: true,
  consent_image: true,
  status: 'confirmed',
})

/** Panel organizatora: sesja i wybrana pielgrzymka w localStorage (jak po wyborze w panelu). */
const seedAdminSession = async (page: Page): Promise<void> => {
  await page.addInitScript(
    ([token, user, pilgrim]) => {
      localStorage.setItem('ordynariat:admin:token', token)
      localStorage.setItem('ordynariat:admin:user', user)
      localStorage.setItem('ordynariat:admin:pilgrimage', pilgrim)
    },
    [
      admin.token,
      JSON.stringify(admin.user),
      JSON.stringify({ id: pilgrimage.id, name: pilgrimage.name, selectedAt: new Date().toISOString() }),
    ] as const,
  )
}

/** Aplikacja pielgrzyma: sesja i kontekst pielgrzymki (`ordynariat:pilgrimage`). */
const seedPilgrimSession = async (page: Page, session: TestSession): Promise<void> => {
  await page.addInitScript(
    ([token, user, pid]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', pid)
    },
    [session.token, JSON.stringify(session.user), pilgrimage.id] as const,
  )
}

test.describe.serial('Dysk: linki do zasobów per grupa (ADR-0068)', () => {
  test.beforeAll(async ({ request }) => {
    test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
    // Setup biegnie w każdym projekcie Chromium (chromium, pixel-7, chromium-offline);
    // wcześniejszy warunek `project.name === 'chromium'` zostawiał pixel-7 bez sesji.
    test.setTimeout(180_000)

    admin = await apiLogin(request, ADMIN_EMAIL)
    const headers = { Authorization: admin.token }
    const list = await request.get('/api/collections/pilgrimages/records?perPage=1', { headers })
    const first = ((await list.json()) as { items: Pilgrimage[] }).items[0]
    if (!first) throw new Error('stos E2E nie ma pielgrzymki (seed)')
    pilgrimage = { id: first.id, name: first.name }

    groupAId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: GROUP_A_NAME,
      color: '#112233',
      sort_order: 900,
    })
    groupBId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: GROUP_B_NAME,
      color: '#332211',
      sort_order: 901,
    })

    pilgrimA = await apiLogin(request, uniqueEmail('e2e-dysk-a'))
    pilgrimB = await apiLogin(request, uniqueEmail('e2e-dysk-b'))
    await assignPilgrim(request, headers, pilgrimA)
    await assignPilgrim(request, headers, pilgrimB)
    await createRecord(request, headers, 'participants', participantData(pilgrimA, groupAId))
    await createRecord(request, headers, 'participants', participantData(pilgrimB, groupBId))
  })

  test.skip(({ browserName }) => browserName !== 'chromium', 'dane stosu przygotowane tylko dla Chromium')

  test('organizator: wymagane pola, limit 300 znaków i dolny pasek akcji', async ({ page }) => {
    await seedAdminSession(page)
    await page.goto('/admin/dysk')

    await expect(page.locator('.utd-admin-bar')).toContainText('Dodaj link')
    await page.getByTestId('drive-admin-add').click()

    const description = page.getByTestId('drive-form-description')
    await expect(description).toHaveAttribute('required', '')
    await expect(description).toHaveAttribute('aria-required', 'true')

    await page.getByTestId('drive-form-save').click()
    await expect(page.getByText('maksymalnie 300 znaków')).toBeVisible()
    await expect(description).toBeFocused()
    await page.getByRole('button', { name: 'Anuluj' }).click()
  })

  test('organizator dodaje link dla grupy A w panelu', async ({ page }) => {
    await seedAdminSession(page)
    await page.goto('/admin/dysk')

    await page.getByTestId('drive-admin-add').click()
    await page.getByTestId('drive-form-description').fill(LINK_DESCRIPTION)
    await page.getByTestId('drive-form-url').fill(LINK_URL)
    await page.getByTestId(`drive-form-group-${groupAId}`).click()
    await page.getByTestId('drive-form-save').click()

    const row = page.getByTestId('drive-admin-row').filter({ hasText: LINK_DESCRIPTION })
    await expect(row).toBeVisible()
    await expect(row).toContainText(GROUP_A_NAME)
  })

  test('uczestnik grupy A widzi link w Dysku i kopiuje go z potwierdzeniem na górze', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL ?? '' })
    await seedPilgrimSession(page, pilgrimA)
    await page.goto('/dysk')

    const card = page.getByTestId('drive-card').filter({ hasText: LINK_DESCRIPTION })
    await expect(card).toBeVisible()
    await expect(card.getByTestId('drive-open')).toHaveAttribute('href', LINK_URL)
    await expect(card.getByTestId('drive-open')).toHaveAttribute('target', '_blank')

    await card.getByTestId('drive-copy').click()

    await expect(
      page.locator('.q-notifications__list--top').filter({ hasText: 'Skopiowano link do dysku' }),
    ).toBeVisible()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(LINK_URL)
  })

  test('uczestnik innej grupy nie widzi linku grupy A', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimB)
    await page.goto('/dysk')

    await expect(page.getByTestId('drive-empty').or(page.getByTestId('drive-list'))).toBeVisible()
    await expect(page.getByTestId('drive-card').filter({ hasText: LINK_DESCRIPTION })).toHaveCount(0)
    await expect(page.getByText(LINK_DESCRIPTION)).toHaveCount(0)
  })
})

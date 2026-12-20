// Dysk (ADR-0068, issue #582): izolacja linków między grupami.
// Scenariusz: linki X dla grupy A oraz Y i Z dla grupy B → uczestnik A widzi tylko X,
// uczestnik B widzi Y i Z, a uczestnik C nie widzi żadnego z nich (UI i API).
// Wymaga stosu z CI (docker compose) i `E2E_ADMIN_EMAIL` z rolą admin.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const SUFFIX = `${Date.now()}`
const DESC_X = `E2E dysk X ${SUFFIX}`
const DESC_Y = `E2E dysk Y ${SUFFIX}`
const DESC_Z = `E2E dysk Z ${SUFFIX}`

interface Pilgrimage {
  id: string
  name: string
}

let admin: TestSession
let pilgrimage: Pilgrimage
let groupAId = ''
let groupBId = ''
let groupCId = ''
let pilgrimA: TestSession
let pilgrimB: TestSession
let pilgrimC: TestSession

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
  email: uniqueEmail('e2e-dysk-izolacja'),
  phone: '600100200',
  consent_processing: true,
  consent_image: true,
  status: 'confirmed',
})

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

/** Opisy linków widocznych przez API dla sesji pielgrzyma (reguły kolekcji). */
const apiDriveDescriptions = async (request: APIRequestContext, session: TestSession): Promise<string[]> => {
  const response = await request.get('/api/collections/drive_links/records?perPage=500', {
    headers: { Authorization: session.token },
  })
  expect(response.ok(), `drive_links GET: ${response.status()}`).toBe(true)
  const body = (await response.json()) as { items?: Array<{ description?: string }> }
  return (body.items ?? []).map((item) => item.description ?? '')
}

const card = (page: Page, description: string) =>
  page.getByTestId('drive-card').filter({ hasText: description })

const waitForDrive = async (page: Page): Promise<void> => {
  await expect(page.getByTestId('drive-empty').or(page.getByTestId('drive-list'))).toBeVisible()
}

test.describe.serial('Dysk: izolacja linków między grupami', () => {
  test.beforeAll(async ({ request }) => {
    test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
    test.setTimeout(180_000)

    admin = await apiLogin(request, ADMIN_EMAIL)
    const headers = { Authorization: admin.token }
    const list = await request.get('/api/collections/pilgrimages/records?perPage=1', { headers })
    const first = ((await list.json()) as { items: Pilgrimage[] }).items[0]
    if (!first) throw new Error('stos E2E nie ma pielgrzymki (seed)')
    pilgrimage = { id: first.id, name: first.name }

    groupAId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: `E2E grupa A ${SUFFIX}`,
      color: '#112233',
      sort_order: 920,
    })
    groupBId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: `E2E grupa B ${SUFFIX}`,
      color: '#332211',
      sort_order: 921,
    })
    groupCId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: `E2E grupa C ${SUFFIX}`,
      color: '#221133',
      sort_order: 922,
    })

    pilgrimA = await apiLogin(request, uniqueEmail('e2e-dysk-izolacja-a'))
    pilgrimB = await apiLogin(request, uniqueEmail('e2e-dysk-izolacja-b'))
    pilgrimC = await apiLogin(request, uniqueEmail('e2e-dysk-izolacja-c'))
    await assignPilgrim(request, headers, pilgrimA)
    await assignPilgrim(request, headers, pilgrimB)
    await assignPilgrim(request, headers, pilgrimC)
    await createRecord(request, headers, 'participants', participantData(pilgrimA, groupAId))
    await createRecord(request, headers, 'participants', participantData(pilgrimB, groupBId))
    await createRecord(request, headers, 'participants', participantData(pilgrimC, groupCId))

    await createRecord(request, headers, 'drive_links', {
      pilgrimage: pilgrimage.id,
      description: DESC_X,
      url: `https://drive.google.com/drive/folders/e2e-x-${SUFFIX}`,
      groups: [groupAId],
      sort_order: 920,
    })
    await createRecord(request, headers, 'drive_links', {
      pilgrimage: pilgrimage.id,
      description: DESC_Y,
      url: `https://drive.google.com/drive/folders/e2e-y-${SUFFIX}`,
      groups: [groupBId],
      sort_order: 921,
    })
    await createRecord(request, headers, 'drive_links', {
      pilgrimage: pilgrimage.id,
      description: DESC_Z,
      url: `https://drive.google.com/drive/folders/e2e-z-${SUFFIX}`,
      groups: [groupBId],
      sort_order: 922,
    })
  })

  test.skip(({ browserName }) => browserName !== 'chromium', 'dane stosu przygotowane tylko dla Chromium')

  test('grupa A widzi tylko link X (UI i API)', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimA)
    await page.goto('/dysk')
    await waitForDrive(page)

    await expect(card(page, DESC_X)).toBeVisible()
    await expect(card(page, DESC_Y)).toHaveCount(0)
    await expect(card(page, DESC_Z)).toHaveCount(0)

    const api = await apiDriveDescriptions(page.request, pilgrimA)
    expect(api).toContain(DESC_X)
    expect(api).not.toContain(DESC_Y)
    expect(api).not.toContain(DESC_Z)
  })

  test('grupa B widzi linki Y i Z, ale nie X (UI i API)', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimB)
    await page.goto('/dysk')
    await waitForDrive(page)

    await expect(card(page, DESC_Y)).toBeVisible()
    await expect(card(page, DESC_Z)).toBeVisible()
    await expect(card(page, DESC_X)).toHaveCount(0)

    const api = await apiDriveDescriptions(page.request, pilgrimB)
    expect(api).toContain(DESC_Y)
    expect(api).toContain(DESC_Z)
    expect(api).not.toContain(DESC_X)
  })

  test('grupa C nie widzi żadnego z linków X, Y, Z (UI i API)', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimC)
    await page.goto('/dysk')
    await waitForDrive(page)

    await expect(card(page, DESC_X)).toHaveCount(0)
    await expect(card(page, DESC_Y)).toHaveCount(0)
    await expect(card(page, DESC_Z)).toHaveCount(0)

    const api = await apiDriveDescriptions(page.request, pilgrimC)
    expect(api).not.toContain(DESC_X)
    expect(api).not.toContain(DESC_Y)
    expect(api).not.toContain(DESC_Z)
  })
})

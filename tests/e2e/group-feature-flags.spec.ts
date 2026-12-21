// Flagi funkcji per grupa (ADR-0093, #473): admin wyłącza Dokumenty i Mszę dla grupy A.
// Pielgrzym A nie widzi tych zakładek i nie wejdzie na nie z adresu; pielgrzym B bez zmian;
// opiekun A nie ma akcji „Funkcje” i nie zapisze flag przez API.
// Wymaga stosu z CI (docker compose) i `E2E_ADMIN_EMAIL` z rolą admin.
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { apiLogin, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const SUFFIX = `${Date.now()}`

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
let guardianA: TestSession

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

const patchUser = async (
  request: APIRequestContext,
  headers: Record<string, string>,
  session: TestSession,
  data: Record<string, unknown>,
): Promise<void> => {
  const response = await request.patch(`/api/collections/users/records/${session.user.id}`, { headers, data })
  if (!response.ok()) throw new Error(`users PATCH: ${response.status()} ${await response.text()}`)
}

const participantData = (session: TestSession, groupId: string): Record<string, unknown> => ({
  user: session.user.id,
  pilgrimage: pilgrimage.id,
  group: groupId,
  first_name: 'Jan',
  last_name: 'Testowy',
  email: uniqueEmail('e2e-funkcje-uczestnik'),
  phone: '600100200',
  consent_processing: true,
  consent_image: true,
  status: 'confirmed',
})

const setDisabled = async (request: APIRequestContext, features: string[]): Promise<void> => {
  const response = await request.patch(`/api/collections/groups/records/${groupAId}`, {
    headers: { Authorization: admin.token },
    data: { disabled_features: features },
  })
  if (!response.ok()) throw new Error(`groups PATCH: ${response.status()} ${await response.text()}`)
}

const seedAdminSession = async (page: Page, session: TestSession): Promise<void> => {
  await page.addInitScript(
    ([token, user, pilgrim]) => {
      localStorage.setItem('ordynariat:admin:token', token)
      localStorage.setItem('ordynariat:admin:user', user)
      localStorage.setItem('ordynariat:admin:pilgrimage', pilgrim)
    },
    [
      session.token,
      JSON.stringify(session.user),
      JSON.stringify({ id: pilgrimage.id, name: pilgrimage.name, selectedAt: new Date().toISOString() }),
    ] as const,
  )
}

const seedPilgrimSession = async (page: Page, session: TestSession, pinned?: string[]): Promise<void> => {
  await page.addInitScript(
    ([token, user, pid, pins]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', pid)
      if (pins) localStorage.setItem('ordynariat:pinned-tabs:v1', pins)
    },
    [
      session.token,
      JSON.stringify(session.user),
      pilgrimage.id,
      pinned ? JSON.stringify(pinned) : '',
    ] as const,
  )
}

const drawer = (page: Page): Locator => page.getByTestId('nav-drawer')

const openMenu = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Otwórz menu' }).click()
  await expect(drawer(page)).toBeVisible()
}

// Telefon z planu (390×844): szuflada i dolny pasek w użyciu.
test.use({ viewport: { width: 390, height: 844 } })

test.describe.serial('Funkcje aplikacji per grupa (ADR-0093)', () => {
  test.beforeAll(async ({ request }) => {
    test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
    test.setTimeout(180_000)

    admin = await apiLogin(request, ADMIN_EMAIL)
    const headers = { Authorization: admin.token }
    const list = await request.get('/api/collections/pilgrimages/records?perPage=1', { headers })
    const first = ((await list.json()) as { items: Pilgrimage[] }).items[0]
    if (!first) throw new Error('stos E2E nie ma pielgrzymki (seed)')
    pilgrimage = { id: first.id, name: first.name }

    // Ujemne sort_order: obie grupy muszą trafić na 1. stronę paginacji mobilnej (10 wierszy),
    // nawet gdy równoległe specy dopiszą do pielgrzymki własne grupy.
    groupAId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: `E2E funkcje A ${SUFFIX}`,
      color: '#112233',
      sort_order: -2,
    })
    groupBId = await createRecord(request, headers, 'groups', {
      pilgrimage: pilgrimage.id,
      name: `E2E funkcje B ${SUFFIX}`,
      color: '#332211',
      sort_order: -1,
    })

    pilgrimA = await apiLogin(request, uniqueEmail('e2e-funkcje-a'))
    pilgrimB = await apiLogin(request, uniqueEmail('e2e-funkcje-b'))
    guardianA = await apiLogin(request, uniqueEmail('e2e-funkcje-opiekun'))
    await patchUser(request, headers, pilgrimA, { role: 'user', assigned_pilgrimage: pilgrimage.id })
    await patchUser(request, headers, pilgrimB, { role: 'user', assigned_pilgrimage: pilgrimage.id })
    await patchUser(request, headers, guardianA, {
      role: 'opiekun',
      assigned_pilgrimage: pilgrimage.id,
      guardian_group: groupAId,
    })
    guardianA = { ...guardianA, user: { ...guardianA.user, role: 'opiekun', guardianGroup: groupAId } }
    await createRecord(request, headers, 'participants', participantData(pilgrimA, groupAId))
    await createRecord(request, headers, 'participants', participantData(pilgrimB, groupBId))
  })

  test.skip(({ browserName }) => browserName !== 'chromium', 'dane stosu przygotowane tylko dla Chromium')

  test('admin wyłącza Dokumenty i Mszę dla grupy A w panelu', async ({ page }) => {
    await seedAdminSession(page, admin)
    await page.goto('/admin/grupy')

    await page.getByTestId(`admin-group-features-${groupAId}`).click()
    const dialog = page.getByTestId('admin-group-features')
    await expect(dialog).toBeVisible()
    await dialog.getByTestId('admin-group-feature-dokumenty').click()
    await dialog.getByTestId('admin-group-feature-msza').click()
    await expect(dialog.getByTestId('admin-group-feature-dokumenty')).toHaveAttribute('aria-checked', 'false')
    await page.getByTestId('admin-group-features-save').click()

    await expect(dialog).toBeHidden()
    await expect(page.getByTestId(`admin-group-features-count-${groupAId}`)).toContainText('Wyłączone: 2')
    await expect(page.getByTestId(`admin-group-features-count-${groupBId}`)).toContainText(
      'Wszystkie włączone',
    )
  })

  test('pielgrzym A nie widzi wyłączonych zakładek i nie wejdzie na nie z adresu', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimA)
    await page.goto('/plan')
    await openMenu(page)
    await expect(drawer(page).getByTestId('nav-plan')).toHaveCount(1)
    await expect(drawer(page).getByTestId('nav-dokumenty')).toHaveCount(0)
    await expect(drawer(page).getByTestId('nav-live-mass')).toHaveCount(0)

    await page.goto('/dokumenty')
    await expect(page).toHaveURL(/\/plan$/)
    await expect(page.getByText('Ta funkcja jest wyłączona dla Twojej grupy.')).toBeVisible()

    await page.goto('/msza')
    await expect(page).toHaveURL(/\/plan$/)
  })

  test('przypięta wyłączona zakładka wypada z paska; pasek nie jest pusty', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimA, ['dokumenty', 'msza'])
    await page.goto('/plan')

    await expect(page.getByTestId('bottom-nav')).toBeVisible()
    await expect(page.getByTestId('bottom-nav-dokumenty')).toHaveCount(0)
    await expect(page.getByTestId('bottom-nav-msza')).toHaveCount(0)
    await expect(page.getByTestId('bottom-nav-plan')).toBeVisible()
  })

  test('pielgrzym B (inna grupa) widzi obie zakładki i wchodzi na nie', async ({ page }) => {
    await seedPilgrimSession(page, pilgrimB)
    await page.goto('/plan')
    await openMenu(page)
    await expect(drawer(page).getByTestId('nav-dokumenty')).toHaveCount(1)
    await expect(drawer(page).getByTestId('nav-live-mass')).toHaveCount(1)

    await page.goto('/msza')
    await expect(page).toHaveURL(/\/msza$/)
  })

  test('opiekun A nie ma akcji „Funkcje” i nie zapisze flag przez API', async ({ page, request }) => {
    await seedAdminSession(page, guardianA)
    await page.goto('/admin/grupy')
    await expect(page.getByTestId('admin-groups-list')).toBeVisible()
    await expect(page.getByTestId(`admin-group-features-${groupAId}`)).toHaveCount(0)

    const response = await request.patch(`/api/collections/groups/records/${groupAId}`, {
      headers: { Authorization: guardianA.token },
      data: { disabled_features: [] },
    })
    expect(response.ok()).toBe(false)
  })

  test('ponowne włączenie przywraca zakładki pielgrzymowi A', async ({ page, request }) => {
    await setDisabled(request, [])
    await seedPilgrimSession(page, pilgrimA)
    await page.goto('/plan')
    await openMenu(page)
    await expect(drawer(page).getByTestId('nav-dokumenty')).toHaveCount(1)

    await page.goto('/msza')
    await expect(page).toHaveURL(/\/msza$/)
  })
})

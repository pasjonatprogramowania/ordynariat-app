/**
 * Bezpieczeństwo wyszukiwarek (#245): ładunki próbujące domknąć string filtra
 * PocketBase nie mogą dać 5xx, nieobsłużonego wyjątku strony ani ujawnić
 * rekordów spoza dosłownego wyszukiwania.
 *
 * Web (`/spiewnik`, `/modlitwy`) działa bez logowania. Panel organizatora
 * wymaga `E2E_ADMIN_EMAIL`, a sesję wystawiamy raz przez API (limit OTP 1 kod/60 s).
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiLogin, findPilgrimageId, restoreSession, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const PILGRIMAGE_SLUG = 'pielgrzymka-demo-2026'

interface Payload {
  name: string
  value: string
  /** Fraza po escapowaniu jest dosłowna - lista wyników musi zostać pusta. */
  expectNoMatches?: boolean
}

/**
 * Ładunki z #245: domknięcie cudzysłowu z warunkiem OR, backslash przed
 * cudzysłowem z `%` (wildcard LIKE) oraz ciąg dłuższy niż typowa fraza.
 */
const PAYLOADS: readonly Payload[] = [
  { name: 'cudzysłów z OR', value: '" || 1=1 || "', expectNoMatches: true },
  { name: 'backslash, % i cudzysłów', value: '\\ % \\"' },
  { name: '500 znaków', value: 'a'.repeat(500) },
]

interface ErrorWatch {
  serverErrors: string[]
  pageErrors: string[]
}

/** Zbiera odpowiedzi 5xx i nieobsłużone wyjątki strony; asercja po każdym ładunku. */
const watchErrors = (page: Page): ErrorWatch => {
  const watch: ErrorWatch = { serverErrors: [], pageErrors: [] }
  page.on('response', (response) => {
    if (response.status() >= 500) watch.serverErrors.push(`${response.status()} ${response.url()}`)
  })
  page.on('pageerror', (error) => watch.pageErrors.push(String(error)))
  return watch
}

const expectNoErrors = (watch: ErrorWatch): void => {
  expect(watch.serverErrors, 'odpowiedzi HTTP 5xx').toEqual([])
  expect(watch.pageErrors, 'nieobsłużone wyjątki strony').toEqual([])
}

/**
 * Wpisuje ładunek i czeka na odpowiedź wyszukiwania: pierwsze żądanie do
 * kolekcji z operatorem `~` (początkowe filtry listy go nie mają).
 */
const searchAndWait = async (
  page: Page,
  input: Locator,
  payload: string,
  collection: string,
): Promise<number> => {
  const response = page.waitForResponse(
    (candidate) => {
      if (!candidate.url().includes(`/api/collections/${collection}/records`)) return false
      const filter = new URL(candidate.url()).searchParams.get('filter') ?? ''
      return filter.includes('~')
    },
    { timeout: 20_000 },
  )
  await input.fill(payload)
  return (await response).status()
}

/**
 * Po ładunku pole dalej jest widoczne i daje się wyczyścić (przez model pola).
 * Kliknięcie ikony X w panelu użytkowników to osobna ścieżka - nie tutaj.
 */
const expectResponsive = async (input: Locator): Promise<void> => {
  await expect(input).toBeVisible()
  await input.fill('')
  await expect(input).toHaveValue('')
}

const WEB_VIEWS = [
  {
    name: 'śpiewnik',
    path: '/spiewnik',
    input: 'input[name="songbook-search"]',
    collection: 'songs',
    statusId: 'songbook-search-status',
    empty: 'Nie znaleziono pieśni',
  },
  {
    name: 'modlitwy',
    path: '/modlitwy',
    input: 'input[name="prayers-search"]',
    collection: 'prayers',
    statusId: 'prayers-search-status',
    empty: 'Nie znaleziono modlitwy',
  },
] as const

test.describe('web: wyszukiwarki odporne na wstrzykiwanie filtrów (#245)', () => {
  for (const view of WEB_VIEWS) {
    for (const payload of PAYLOADS) {
      test(`${view.name}: ${payload.name}`, async ({ page }) => {
        await page.goto(view.path)
        const rows = page.locator('.q-page .q-list .q-item')
        await expect(rows.first()).toBeVisible({ timeout: 15_000 })
        const input = page.locator(view.input)

        const watch = watchErrors(page)
        const status = await searchAndWait(page, input, payload.value, view.collection)
        expect(status, 'status odpowiedzi wyszukiwania').toBeLessThan(500)

        if (payload.expectNoMatches) {
          // Po escapowaniu fraza jest dosłowna: zero trafień i polski stan pusty.
          await expect(page.getByTestId(view.statusId)).toHaveText('Znaleziono: 0', {
            timeout: 15_000,
          })
          await expect(page.getByText(view.empty)).toBeVisible({ timeout: 15_000 })
        }

        await expectResponsive(input)
        expectNoErrors(watch)
      })
    }
  }
})

test.describe('panel admina: wyszukiwarki odporne na wstrzykiwanie filtrów (#245)', () => {
  test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')

  let session: TestSession
  let participantsPath = ''

  test.beforeAll(async ({ request }, testInfo) => {
    if (!ADMIN_EMAIL || testInfo.project.name !== 'chromium') return
    test.setTimeout(120_000)
    session = await apiLogin(request, ADMIN_EMAIL)
    expect(session.user.role, 'konto E2E_ADMIN_EMAIL musi mieć rolę admin').toBe('admin')
    const pilgrimageId = await findPilgrimageId(request, PILGRIMAGE_SLUG)
    participantsPath = `/admin/pielgrzymki/${pilgrimageId}/uczestnicy`
  })

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'limit OTP 1 kod/60 s - panel logujemy raz na przebieg')
    if (!ADMIN_EMAIL) return
    await restoreSession(page, session)
  })

  for (const payload of PAYLOADS) {
    test(`uczestnicy: ${payload.name}`, async ({ page }) => {
      await page.goto(participantsPath)
      const table = page.getByTestId('admin-participants-table')
      await expect(table).toBeVisible({ timeout: 15_000 })
      const rows = page.locator('[data-testid^="admin-row-"]')
      await expect.poll(() => rows.count(), { timeout: 15_000 }).toBeGreaterThan(0)
      const input = page.getByTestId('admin-participants-search')

      const watch = watchErrors(page)
      const status = await searchAndWait(page, input, payload.value, 'participants')
      expect(status, 'status odpowiedzi wyszukiwania').toBeLessThan(500)

      if (payload.expectNoMatches) {
        await expect.poll(() => rows.count(), { timeout: 15_000 }).toBe(0)
      }

      await expectResponsive(input)
      expectNoErrors(watch)
    })

    test(`użytkownicy: ${payload.name}`, async ({ page }) => {
      await page.goto('/admin/uzytkownicy')
      const table = page.getByTestId('admin-users-table')
      await expect(table).toBeVisible({ timeout: 15_000 })
      const rows = page.locator('[data-testid^="admin-user-row-"]')
      await expect.poll(() => rows.count(), { timeout: 15_000 }).toBeGreaterThan(0)
      const input = page.getByLabel(/Szukaj po adresie e-mail/i)

      const watch = watchErrors(page)
      const status = await searchAndWait(page, input, payload.value, 'users')
      expect(status, 'status odpowiedzi wyszukiwania').toBeLessThan(500)

      if (payload.expectNoMatches) {
        await expect.poll(() => rows.count(), { timeout: 15_000 }).toBe(0)
      }

      await expectResponsive(input)
      expectNoErrors(watch)
    })
  }
})

import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test'
import { findPilgrimageId } from './helpers/auth'
import { ackE2eeDialog, assignStaffToPilgrimage } from './helpers/e2ee'

interface Auth {
  token: string
  record: { id: string; email: string; role: string; is_superadmin?: boolean }
}

/** Konto demo jak w chat-v2.spec.ts; bez demo-loginu (np. w CI) scenariusz jest pomijany. */
const resolveAuth = async (request: APIRequestContext, kind: 'user' | 'admin'): Promise<Auth | null> => {
  const demo = await request.post('/api/ordynariat/demo-login', {
    data: { email: ['demo', `${kind}.pl`].join('@'), code: '12345' },
  })
  return demo.ok() ? ((await demo.json()) as Auth) : null
}

/** Sesja pielgrzyma (web) albo organizatora (panel) w localStorage - wzorzec z chat-v2.spec.ts. */
const seedSession = async (page: Page, auth: Auth, pilgrimageId: string, mode: 'web' | 'admin') => {
  const user = JSON.stringify({
    ...auth.record,
    name: 'Uczestnik E2E',
    isSuperadmin: Boolean(auth.record.is_superadmin),
  })
  const pilgrimage =
    mode === 'web'
      ? pilgrimageId
      : JSON.stringify({ id: pilgrimageId, name: 'Pielgrzymka E2E', selectedAt: new Date().toISOString() })
  const pilgrimageKey = mode === 'web' ? 'ordynariat:pilgrimage' : 'ordynariat:admin:pilgrimage'
  await page.addInitScript(
    ([prefix, token, userJson, pgKey, pgValue]) => {
      localStorage.setItem(`${prefix}:token`, token)
      localStorage.setItem(`${prefix}:user`, userJson)
      localStorage.setItem(pgKey, pgValue)
    },
    [`ordynariat:${mode}`, auth.token, user, pilgrimageKey, pilgrimage] as const,
  )
}

/** Odpowiedź na pins startuje po wczytaniu wiadomości - dowód, że scalanie odpowiedzi się wykonało. */
const waitForPins = (page: Page) =>
  page.waitForResponse((res) => res.url().includes('/api/collections/chat_pins/records'))

type ScenarioArgs = { page: Page; request: APIRequestContext; testInfo: TestInfo }

/**
 * #757/#770: wejście do pokoju, wyjście i powrót z wstrzymaną odpowiedzią GET listy wiadomości.
 * Wiadomość wysłana w trakcie trzymania odpowiedzi musi zostać widoczna dokładnie raz.
 */
const raceScenario = async ({ page, request, testInfo }: ScenarioArgs, kind: 'user' | 'admin') => {
  test.slow()
  const auth = await resolveAuth(request, kind)
  test.skip(!auth, 'demo-login wyłączony poza developmentem (brak konta testowego)')
  if (!auth) return
  const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
  if (kind === 'admin') await assignStaffToPilgrimage(request, auth, pilgrimageId)
  await page.setViewportSize(kind === 'user' ? { width: 390, height: 844 } : { width: 1280, height: 800 })
  await seedSession(page, auth, pilgrimageId, kind === 'user' ? 'web' : 'admin')
  await page.goto(kind === 'user' ? '/chat' : '/admin/komunikacja')

  const roomRow = page.locator('[data-testid^="chat-room-"]').filter({ hasText: 'Grupa' }).first()
  await expect(roomRow).toBeVisible({ timeout: 15_000 })
  const firstLoad = waitForPins(page)
  await roomRow.click()
  await ackE2eeDialog(page)
  await expect(page.getByTestId('chat-composer-input')).toBeVisible({ timeout: 15_000 })
  await firstLoad
  // Klucz pokoju musi być gotowy, zanim zatrzymamy odpowiedzi serwera; inaczej wysyłka jest odrzucona.
  await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', { timeout: 30_000 })
  const roomId = new URL(page.url()).pathname.split('/').filter(Boolean).pop() ?? ''
  await page.getByTestId('chat-back-btn').click()

  const messagesUrl = '/api/collections/chat_messages/records'
  let releaseHold = (): void => {}
  const released = new Promise<void>((resolve) => (releaseHold = resolve))
  let markHeld = (): void => {}
  const heldOnce = new Promise<void>((resolve) => (markHeld = resolve))
  await page.route(
    (url) => url.href.includes(messagesUrl) && url.search.includes(roomId),
    async (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      // Najpierw prawdziwa odpowiedź serwera, potem trzymanie jej do zwolnienia.
      const response = await route.fetch()
      markHeld()
      await released
      await route.fulfill({ response })
    },
  )
  const secondLoad = waitForPins(page)
  await page.getByTestId(`chat-room-${roomId}`).click()
  await heldOnce
  await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', { timeout: 30_000 })

  const text = `Wyścig wczytania ${Date.now().toString(36)}`
  await page.getByTestId('chat-composer-input').fill(text)
  const postResponse = page.waitForResponse(
    (res) => res.url().includes(messagesUrl) && res.request().method() === 'POST',
  )
  await page.getByTestId('chat-send-btn').click()
  const bubble = page.locator('[data-testid^="chat-msg-"]', { hasText: text })
  await expect(bubble).toHaveCount(1)
  const beforeReload = testInfo.outputPath('1-wyslana.png')
  await page.screenshot({ path: beforeReload })

  releaseHold()
  await secondLoad
  const post = await postResponse
  expect(post.ok(), 'wysłanie wiadomości').toBe(true)
  await testInfo.attach('1-wyslana', { path: beforeReload, contentType: 'image/png' })
  await expect(bubble, 'spóźnione wczytanie nie usuwa ani nie dubluje wiadomości').toHaveCount(1)
  const afterReload = testInfo.outputPath('2-po-wczytaniu.png')
  await page.screenshot({ path: afterReload })
  await testInfo.attach('2-po-wczytaniu', { path: afterReload, contentType: 'image/png' })
}

const WEB_TITLE = 'pielgrzym: spóźnione wczytanie pokoju nie usuwa wysłanej wiadomości (#757)'
const PANEL_TITLE = 'panel: spóźnione wczytanie pokoju nie usuwa wysłanej wiadomości (#770)'

// Service worker pobiera dane poza zasięgiem `page.route`, więc odpowiedzi nie dałoby się zatrzymać.
test.use({ serviceWorkers: 'block' })

test.describe('Czat: wyścig wczytania pokoju (#757, #770)', () => {
  test(WEB_TITLE, ({ page, request }, testInfo) => raceScenario({ page, request, testInfo }, 'user'))
  test(PANEL_TITLE, ({ page, request }, testInfo) => raceScenario({ page, request, testInfo }, 'admin'))
})

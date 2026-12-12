/**
 * Asystent AI (ADR-0064, issue #358): domyślnie model w telefonie, opcjonalnie OpenRouter.
 *
 * Model lokalny nie jest pobierany (~620 MB): test sprawdza komunikat przed pobraniem i wejście z menu.
 * OpenRouter jest przechwytywany (`page.route`) — test nie wychodzi do sieci. Sprawdza: zgodę przed
 * włączeniem, strumieniowaną odpowiedź, historię po odświeżeniu (IndexedDB), że klucz nie trafia
 * do PocketBase oraz że wylogowanie usuwa klucz i historię.
 */
import { expect, test, type Page } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'
import { expectNoSeriousViolations, scanPage, setTheme } from './helpers/axe'

const KEY = 'sk-or-e2e-not-a-secret'
const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions'

const sse = (...chunks: string[]): string =>
  chunks
    .map((c) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: c } }] })}\n\n`)
    .join('') + 'data: [DONE]\n\n'

const logout = async (page: Page): Promise<void> => {
  const item = page.getByTestId('nav-drawer').getByText('Wyloguj')
  const menuButton = page.getByRole('toolbar').getByLabel('Otwórz menu')
  await expect.poll(async () => (await item.isVisible()) || (await menuButton.isVisible())).toBe(true)
  if (!(await item.isVisible())) await menuButton.click()
  await item.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Wyloguj' }).click()
}

test('asystent: zgoda, odpowiedź z OpenRoutera, historia w urządzeniu, czyszczenie po wylogowaniu', async ({
  page,
}) => {
  const sentToOpenRouter: { auth: string | null; body: string }[] = []
  await page.route(OPENROUTER, async (route) => {
    sentToOpenRouter.push({
      auth: await route.request().headerValue('authorization'),
      body: route.request().postData() ?? '',
    })
    await route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Access-Control-Allow-Origin': '*',
      },
      body: sse('Msza ', 'jest o 9:00.'),
    })
  })
  const leaks: string[] = []
  page.on('request', (req) => {
    if (req.url().startsWith(OPENROUTER)) return
    const blob = `${req.url()} ${JSON.stringify(req.headers())} ${req.postData() ?? ''}`
    if (blob.includes(KEY)) leaks.push(req.url())
  })

  await loginAs(page, uniqueEmail('e2e-assistant'))
  await page.goto('/asystent')
  await page.getByTestId('assistant-provider').click()
  await page.getByTestId('assistant-use-openrouter').click()

  // Bez zgody przycisk jest nieaktywny, nawet z kluczem.
  await expect(page.getByTestId('assistant-consent-warning')).toContainText('OpenRouter')
  await expect(page.getByTestId('assistant-consent-hint')).toContainText('klucz')
  expectNoSeriousViolations(await scanPage(page))
  await page.getByTestId('assistant-api-key').fill(KEY)
  await expect(page.getByTestId('assistant-enable')).toBeDisabled()
  await page.getByTestId('assistant-api-key-toggle').click()
  await expect(page.getByTestId('assistant-api-key')).toHaveAttribute('type', 'text')
  await page.getByTestId('assistant-consent-check').click()
  await page.getByTestId('assistant-enable').click()

  await expect(page.getByTestId('assistant-provider')).toContainText('OpenRouter')
  const newBox = await page.getByTestId('assistant-new').boundingBox()
  const modelBox = await page.getByTestId('assistant-provider').boundingBox()
  expect(newBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  expect(modelBox?.height ?? 0).toBeGreaterThanOrEqual(44)

  await page.getByTestId('assistant-input').fill('Kiedy msza?')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByTestId('assistant-msg-reply')).toContainText('Msza jest o 9:00.')
  expect(sentToOpenRouter).toHaveLength(1)
  expect(sentToOpenRouter[0]?.auth).toBe(`Bearer ${KEY}`)
  expect(sentToOpenRouter[0]?.body).toContain('Kiedy msza?')

  // Historia przeżywa odświeżenie (IndexedDB urządzenia).
  await page.reload()
  await expect(page.getByTestId('assistant-msg-user')).toContainText('Kiedy msza?')
  await expect(page.getByTestId('assistant-msg-reply')).toContainText('Msza jest o 9:00.')

  // Audyt mobilny (AGENTS § 14.10): 360×640, oba motywy, bez poziomego scrolla.
  await page.setViewportSize({ width: 360, height: 640 })
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme)
    await expect(page.getByTestId('assistant-msg-reply')).toBeVisible()
    expectNoSeriousViolations(await scanPage(page))
    // scrollWidth nie wystarcza: kontener strony przycina przepełnienie, więc mierzymy elementy.
    const overflowing = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="assistant-"]')]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 0.5)
        .map((el) => el.getAttribute('data-testid')),
    )
    expect(overflowing).toEqual([])
  }

  // Wylogowanie usuwa klucz, zgodę i historię z urządzenia.
  await logout(page)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const stored = localStorage.getItem('ordynariat:assistant:settings-v1')
        const history = await new Promise<unknown>((resolve) => {
          const open = indexedDB.open('ordynariat-assistant', 1)
          open.onsuccess = () => {
            const db = open.result
            if (!db.objectStoreNames.contains('conversations')) return resolve(null)
            const get = db.transaction('conversations').objectStore('conversations').get('default')
            get.onsuccess = () => {
              db.close()
              resolve(get.result ?? null)
            }
          }
          open.onerror = () => resolve(null)
        })
        return { stored, history }
      }),
    )
    .toEqual({ stored: null, history: null })

  expect(leaks, 'klucz OpenRouter w żądaniu poza OpenRouterem').toEqual([])
})

test('asystent: potwierdza nową rozmowę i wyłączenie OpenRoutera', async ({ page }) => {
  await page.route(OPENROUTER, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' },
      body: sse('Odpowiedź.'),
    }),
  )
  await loginAs(page, uniqueEmail('e2e-assistant-confirm'))
  await page.goto('/asystent')
  await page.getByTestId('assistant-provider').click()
  await page.getByTestId('assistant-use-openrouter').click()
  await page.getByTestId('assistant-api-key').fill(KEY)
  await page.getByTestId('assistant-consent-check').click()
  await page.getByTestId('assistant-enable').click()
  await page.getByTestId('assistant-input').fill('Pytanie')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByTestId('assistant-msg-reply')).toContainText('Odpowiedź.')

  // „Nowa rozmowa” nie pyta: bieżąca trafia do historii i można ją przywrócić (ADR-0080).
  await page.getByTestId('assistant-new').click()
  await expect(page.getByTestId('assistant-msg-user')).toHaveCount(0)
  await page.getByTestId('assistant-history-open').click()
  await page.getByTestId('assistant-history-item').filter({ hasText: 'Pytanie' }).click()
  await expect(page.getByTestId('assistant-msg-user')).toContainText('Pytanie')

  await page.getByTestId('assistant-provider').click()
  await page.getByTestId('assistant-use-local').click()
  await expect(page.getByText('Wyłączyć OpenRouter?', { exact: true })).toBeVisible()
  await page.getByTestId('assistant-confirm').last().click()
  await expect(page.getByTestId('assistant-local-notice')).toBeVisible()
})

test('asystent: domyślnie model w telefonie z rozmiarem pobrania, wejście z menu, czytelny na 360×640', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await loginAs(page, uniqueEmail('e2e-assistant-local'))
  const nav = page.getByTestId('nav-assistant')
  if (!(await nav.isVisible())) await page.getByRole('toolbar').getByLabel('Otwórz menu').click()
  await nav.click()
  await expect(page).toHaveURL(/\/asystent$/)

  const notice = page.getByTestId('assistant-local-notice')
  await expect(notice).toContainText(/\d+ MB/)
  await expect(notice).toContainText('telefon')
  await expect(page.getByTestId('assistant-local-download')).toBeVisible()
  await expect(page.getByTestId('assistant-use-openrouter')).toBeVisible()
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme)
    expectNoSeriousViolations(await scanPage(page))
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow, 'poziomy scroll na 360 px').toBe(false)
  const chatTab = await page.getByTestId('bottom-nav-chat').boundingBox()
  expect(chatTab).not.toBeNull()
  expect((chatTab?.x ?? 0) + (chatTab?.width ?? 0), 'Czat poza ekranem 360 px').toBeLessThanOrEqual(360.5)
})

test('asystent: błąd odpowiedzi pokazuje komunikat, „Ponów" wysyła pytanie ponownie', async ({ page }) => {
  let calls = 0
  await page.route(OPENROUTER, async (route) => {
    calls += 1
    if (calls === 1) {
      await route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'nie dziś' })
      return
    }
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' },
      body: sse('Udało się za drugim razem.'),
    })
  })

  await loginAs(page, uniqueEmail('e2e-assistant-retry'))
  await page.goto('/asystent')
  await page.getByTestId('assistant-provider').click()
  await page.getByTestId('assistant-use-openrouter').click()
  await page.getByTestId('assistant-api-key').fill(KEY)
  await page.getByTestId('assistant-consent-check').click()
  await page.getByTestId('assistant-enable').click()

  await page.getByTestId('assistant-input').fill('Kiedy msza?')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByTestId('assistant-error')).toBeVisible()
  await page.getByTestId('assistant-retry').click()
  await expect(page.getByTestId('assistant-msg-reply')).toContainText('Udało się za drugim razem.')
  // Pytanie nie jest zdublowane w historii po ponowieniu.
  await expect(page.getByTestId('assistant-msg-user')).toHaveCount(1)
  expect(calls).toBe(2)
})

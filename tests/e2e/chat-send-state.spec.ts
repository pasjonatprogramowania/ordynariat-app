import { expect, test, type Page } from '@playwright/test'
import { findPilgrimageId } from './helpers/auth'
import { ackE2eeDialog } from './helpers/e2ee'
import { createIsolatedRoom, resolveAuth, seedSession } from './helpers/isolatedRoom'

// Service worker pobiera dane poza zasięgiem `page.route`, więc odmowy serwera nie dałoby się udać.
test.use({ serviceWorkers: 'block' })

/** Co robi serwer z wysyłaną wiadomością: brak odpowiedzi, odmowa albo normalna praca. */
type Server = 'hang' | 'offline' | 'refuse' | 'ok'

/** Zmienia motyw tak jak przełącznik w ustawieniach. Sama klasa na `body` nie przemalowuje części Quasara. */
const setDark = (page: Page, dark: boolean) =>
  page.evaluate((value) => {
    type Ui = { dark: boolean; toggleDark: () => void }
    type Root = Element & {
      __vue_app__?: { config: { globalProperties: { $pinia: { _s: Map<string, Ui> } } } }
    }
    const root = document.querySelector<Root>('#app')
    const ui = root?.__vue_app__?.config.globalProperties.$pinia._s.get('ui')
    if (!ui) throw new Error('brak sklepu `ui`')
    if (ui.dark !== value) ui.toggleDark()
  }, dark)

test('pielgrzym widzi, czy wiadomość czeka na zasięg, i ponawia nieudaną (#763)', async ({
  page,
  request,
}, testInfo) => {
  test.slow()
  const auth = await resolveAuth(request, 'user')
  test.skip(!auth, 'demo-login wyłączony poza developmentem (brak konta testowego)')
  if (!auth) return
  const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
  const { roomId, cleanup } = await createIsolatedRoom(request, auth, pilgrimageId)

  /** Zrzut na dwóch telefonach w jasnym i ciemnym motywie; przy okazji brak poziomego scrolla. */
  const shots = async (name: string): Promise<void> => {
    for (const [width, height] of [
      [390, 844],
      [360, 640],
    ] as const) {
      await page.setViewportSize({ width, height })
      for (const dark of [false, true]) {
        await setDark(page, dark)
        const path = testInfo.outputPath(`${name}-${width}-${dark ? 'ciemny' : 'jasny'}.png`)
        await page.screenshot({ path, animations: 'disabled' })
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `poziomy scroll przy ${width} px`).toBeLessThanOrEqual(0)
    }
    await setDark(page, false)
    await page.setViewportSize({ width: 390, height: 844 })
  }

  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedSession(page, auth, pilgrimageId, 'web')
    await page.goto('/chat')
    await page.getByTestId(`chat-room-${roomId}`).click({ timeout: 15_000 })
    await ackE2eeDialog(page)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 30_000,
    })

    let server: Server = 'hang'
    let release = (): void => {}
    const hanging = new Promise<void>((resolve) => (release = resolve))
    const keys: (string | undefined)[] = []
    await page.route('**/api/collections/chat_messages/records*', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      keys.push(route.request().headers()['x-idempotency-key'])
      if (server === 'hang') await hanging
      if (server === 'ok') return route.continue()
      if (server === 'refuse') return route.fulfill({ status: 400, json: { message: 'Odmowa', data: {} } })
      return route.abort('connectionreset')
    })

    const text = `Zbiórka ${Date.now().toString(36)}`
    await page.getByTestId('chat-composer-input').fill(text)
    await page.getByTestId('chat-send-btn').click()
    const bubble = page.locator('[data-testid^="chat-msg-"]', { hasText: text })
    const state = page.getByTestId('chat-msg-state')
    await expect(state).toContainText('Wysyłanie…')
    await shots('1-wysylanie')

    server = 'offline'
    release()
    await expect(state).toContainText('Czeka na zasięg – wyśle się sama')
    await expect(page.getByTestId('chat-msg-retry')).toHaveCount(0)
    await shots('2-czeka')

    server = 'refuse'
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(state).toContainText('Nie wysłano', { timeout: 30_000 })
    const retry = page.getByTestId('chat-msg-retry')
    const box = await retry.boundingBox()
    expect(Math.min(box?.width ?? 0, box?.height ?? 0), 'przycisk co najmniej 44 px').toBeGreaterThanOrEqual(
      44,
    )
    await shots('3-nie-wyslano')

    server = 'ok'
    await retry.click()
    await expect(state).toHaveCount(0, { timeout: 15_000 })
    await expect(bubble).toHaveCount(1)
    expect(new Set(keys).size, 'każda próba ma ten sam klucz').toBe(1)
    await shots('4-wyslano')

    await page.reload()
    await expect(bubble, 'po odświeżeniu jest dokładnie jedna').toHaveCount(1, { timeout: 30_000 })
  } finally {
    await cleanup()
  }
})

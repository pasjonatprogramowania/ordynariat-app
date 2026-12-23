import { expect, test, type Page } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

const DB = 'ordynariat-cache'
const STORE = 'queue'
const ENTRY_ID = 'e2e-queue-owner'

/** Wiadomość napisana bez zasięgu przez zalogowaną osobę, zapisana w kolejce tego telefonu. */
const queueMessageOfCurrentUser = (page: Page): Promise<void> =>
  page.evaluate(
    async ([db, store, id]) => {
      const { id: ownerId } = JSON.parse(localStorage.getItem('ordynariat:web:user') ?? '{}') as {
        id: string
      }
      const open = indexedDB.open(db, 1)
      open.onupgradeneeded = () => open.result.createObjectStore(store, { keyPath: 'id' })
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const transaction = database.transaction(store, 'readwrite')
      transaction.objectStore(store).put({
        id,
        ownerId,
        kind: 'chat.message.send',
        payload: { room: 'pokoj-e2e-000001', body: 'Wiadomość pierwszej osoby', type: 'text' },
        idempotencyKey: id,
        createdAt: new Date().toISOString(),
        attempts: 0,
        state: 'queued',
        lastError: null,
        nextAttemptAt: null,
      })
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
      })
      database.close()
    },
    [DB, STORE, ENTRY_ID] as const,
  )

const queuedIds = (page: Page): Promise<unknown[]> =>
  page.evaluate(
    async ([db, store]) => {
      const open = indexedDB.open(db, 1)
      const database = await new Promise<IDBDatabase>(
        (resolve) => (open.onsuccess = () => resolve(open.result)),
      )
      const all = database.transaction(store).objectStore(store).getAllKeys()
      const keys = await new Promise<unknown[]>((resolve) => (all.onsuccess = () => resolve(all.result)))
      database.close()
      return keys
    },
    [DB, STORE] as const,
  )

const SESSION_KEYS = ['ordynariat:web:token', 'ordynariat:web:user'] as const

/** Zapamiętuje sesję i wylogowuje; ponowne logowanie tą samą osobą nie potrzebuje drugiego kodu. */
const takeSession = (page: Page): Promise<(string | null)[]> =>
  page.evaluate((keys) => {
    const values = keys.map((key) => localStorage.getItem(key))
    for (const key of keys) localStorage.removeItem(key)
    return values
  }, SESSION_KEYS)

test('kolejka: zaległa wiadomość jednej osoby nie wychodzi z konta drugiej na tym samym telefonie (#768)', async ({
  page,
}, testInfo) => {
  test.slow()
  await page.setViewportSize({ width: 390, height: 844 })
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/collections/chat_messages/records')) {
      sent.push(request.url())
    }
  })
  const shot = async (name: string): Promise<void> => {
    const path = testInfo.outputPath(`${name}.png`)
    await page.screenshot({ path })
    await testInfo.attach(name, { path, contentType: 'image/png' })
  }
  const banner = page.getByTestId('offline-queue-banner')

  await loginAs(page, uniqueEmail('e2e-kolejka-pierwsza'))
  await queueMessageOfCurrentUser(page)

  // Gość widzi tylko prośbę o zalogowanie, bez treści cudzej wiadomości.
  const firstSession = await takeSession(page)
  await page.goto('/')
  await expect(page.getByTestId('offline-queue-login')).toBeVisible({ timeout: 15_000 })
  await shot('1-gosc')

  await loginAs(page, uniqueEmail('e2e-kolejka-druga'))
  await page.goto('/plan')
  await expect(page.getByTestId('plan-title')).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(banner).toBeHidden()
  await expect(page.locator('.q-skeleton')).toHaveCount(0)
  await shot('2-druga-osoba')
  expect(sent, 'nic nie wychodzi z konta drugiej osoby').toEqual([])
  expect(await queuedIds(page), 'wiadomość czeka na swoją autorkę').toEqual([ENTRY_ID])

  await takeSession(page)
  await page.evaluate(
    ([keys, values]) => keys.forEach((key, i) => localStorage.setItem(key, values[i] ?? '')),
    [SESSION_KEYS, firstSession] as const,
  )
  const post = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && request.url().includes('/api/collections/chat_messages/records'),
    { timeout: 45_000 },
  )
  await page.goto('/plan')
  await post
  await shot('3-pierwsza-osoba')
})

/**
 * Szyfrowanie czatu end-to-end (ADR-0060, #349): scenariusz na żywym stosie.
 * Dowód: serwer, API i lokalny magazyn nie zawierają jawnej treści, a uczestnik pokoju
 * odczytuje ją po przeładowaniu i na nowym urządzeniu po wpisaniu kodu odzyskiwania.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, findPilgrimageId } from './helpers/auth'
import { ackE2eeDialog, assignStaffToPilgrimage } from './helpers/e2ee'
// @ts-expect-error -- moduł workera push to czysty ESM bez typów
import { chatPayload } from '../../apps/push-worker/src/index.mjs'

interface DemoAuthResult {
  token: string
  record: {
    id: string
    email: string
    role: string
    name?: string
    is_superadmin?: boolean
    assigned_pilgrimage?: string
    guardian_group?: string
    demo_all_pilgrimages?: boolean
  }
}

const demoLogin = async (
  request: APIRequestContext,
  kind: 'user' | 'admin' = 'user',
): Promise<DemoAuthResult | null> => {
  const res = await request.post('/api/ordynariat/demo-login', {
    data: { email: ['demo', `${kind}.pl`].join('@'), code: '12345' },
  })
  return res.ok() ? ((await res.json()) as DemoAuthResult) : null
}

/** Wymagana zależność scenariusza: brak ma być błędem, nie pominięciem (#395). */
const requireDemo = <T>(value: T | null, what: string): T => {
  if (value === null) {
    throw new Error(`${what} niedostępne - włącz DEMO_LOGIN_ENABLED w środowisku testowym`)
  }
  return value
}

/**
 * Wyłącza auto-odzysk (ADR-0120), żeby scenariusz sprawdzał jednorazowy kod odzyskiwania.
 * Zwraca licznik zablokowanych żądań zapieczętowania kopii - scenariusz dowodzi, że blokada zadziałała.
 */
const disableAutoRecoverySeal = async (page: Page): Promise<() => number> => {
  let blocked = 0
  // Żądanie wysyła service worker (NetworkOnly dla POST /api/), a page.route go nie widzi - context.route tak.
  await page.context().route('**/api/ordynariat/chat/e2ee/auto-recovery/seal', (route) => {
    if (route.request().method() === 'POST') {
      blocked += 1
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'disabled' }),
      })
    }
    return route.continue()
  })
  return () => blocked
}

const seedWebSession = async (page: Page, auth: DemoAuthResult, pilgrimageId: string): Promise<void> => {
  await page.addInitScript(
    ([token, user, pgId]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', pgId)
    },
    [
      auth.token,
      JSON.stringify({
        id: auth.record.id,
        email: auth.record.email,
        role: auth.record.role,
        name: auth.record.name || '',
        isSuperadmin: Boolean(auth.record.is_superadmin),
        assignedPilgrimage: auth.record.assigned_pilgrimage || '',
        guardianGroup: auth.record.guardian_group || '',
        demoAllPilgrimages: Boolean(auth.record.demo_all_pilgrimages),
      }),
      pilgrimageId,
    ] as const,
  )
}

const seedAdminSession = async (page: Page, auth: DemoAuthResult, pilgrimageId: string): Promise<void> => {
  await page.addInitScript(
    ([token, user, pgJson]) => {
      localStorage.setItem('ordynariat:admin:token', token)
      localStorage.setItem('ordynariat:admin:user', user)
      localStorage.setItem('ordynariat:admin:pilgrimage', pgJson)
    },
    [
      auth.token,
      JSON.stringify({
        id: auth.record.id,
        email: auth.record.email,
        role: auth.record.role,
        name: auth.record.name || 'Organizator',
        isSuperadmin: Boolean(auth.record.is_superadmin),
        assignedPilgrimage: auth.record.assigned_pilgrimage || '',
        guardianGroup: auth.record.guardian_group || '',
      }),
      JSON.stringify({
        id: pilgrimageId,
        name: 'Pielgrzymka Demonstracyjna 2026',
        selectedAt: new Date().toISOString(),
      }),
    ] as const,
  )
}

/** Serializuje całą zawartość IndexedDB strony (klucze CryptoKey są nieprzezroczyste i serializują się do `{}`). */
const dumpIndexedDb = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const dbs = (await indexedDB.databases?.()) ?? []
    const out: unknown[] = []
    for (const info of dbs) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(info.name!)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const req = db.transaction(store).objectStore(store).getAll()
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
        out.push({ db: info.name, store, rows })
      }
      db.close()
    }
    return JSON.stringify(out)
  })

/**
 * Pokój tylko na ten przebieg: nowa grupa z jednym uczestnikiem (konto demo). Współdzielone pokoje
 * demo mają klucze po innych scenariuszach (np. sztab), więc po resecie tożsamości pielgrzym czekałby
 * na ich dopisanie. Izolacja daje deterministyczny start bez czyszczenia bazy.
 */
const createIsolatedRoom = async (
  request: APIRequestContext,
  user: DemoAuthResult,
  pilgrimageId: string,
): Promise<{ roomId: string; cleanup: () => Promise<void> } | null> => {
  const admin = await demoLogin(request, 'admin')
  if (!admin) return null
  const headers = { Authorization: admin.token }
  const group = (await (
    await request.post('/api/collections/groups/records', {
      headers,
      data: {
        pilgrimage: pilgrimageId,
        name: `Grupa E2EE ${Date.now().toString(36)}`,
        color: '#2E7D32',
        sort_order: 99,
      },
    })
  ).json()) as { id: string }
  const filter = encodeURIComponent(`user = "${user.record.id}" && pilgrimage = "${pilgrimageId}"`)
  const participant = (
    (await (
      await request.get(`/api/collections/participants/records?filter=${filter}`, { headers })
    ).json()) as {
      items: Array<{ id: string; group: string }>
    }
  ).items[0]
  const originalGroup = participant.group
  await request.patch(`/api/collections/participants/records/${participant.id}`, {
    headers,
    data: { group: group.id },
  })
  let roomId = ''
  await expect
    .poll(
      async () => {
        const rooms = (await (
          await request.get(
            `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`group = "${group.id}"`)}`,
            { headers },
          )
        ).json()) as { items: Array<{ id: string }> }
        roomId = rooms.items[0]?.id ?? ''
        return roomId
      },
      { message: 'pokój czatu nowej grupy' },
    )
    .not.toBe('')
  return {
    roomId,
    cleanup: async () => {
      await request.patch(`/api/collections/participants/records/${participant.id}`, {
        headers,
        data: { group: originalGroup },
      })
      await request.delete(`/api/collections/groups/records/${group.id}`, { headers })
    },
  }
}

/** Najmniejszy poprawny PNG (1×1) — przeglądarka zrobi z niego miniaturę WebP. */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const openRoom = async (page: Page, roomId: string): Promise<void> => {
  await page.goto(`/chat/${roomId}`)
  await expect(page.getByTestId('chat-composer-input')).toBeVisible({ timeout: 15_000 })
}

let cleanupRoom: (() => Promise<void>) | null = null

test.describe('Czat szyfrowany end-to-end (ADR-0060)', () => {
  test.afterEach(async () => {
    await cleanupRoom?.()
    cleanupRoom = null
  })

  test('walidacja sędziego: skaner IndexedDB wykrywa jawny tekst', async ({ page }) => {
    await page.goto('/logowanie')
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.open('zz-e2ee-judge', 1)
          req.onupgradeneeded = () => req.result.createObjectStore('rows')
          req.onsuccess = () => {
            const tx = req.result.transaction('rows', 'readwrite')
            tx.objectStore('rows').put({ body: 'TEST-E2E-PLANTED' }, 'k')
            tx.oncomplete = () => {
              req.result.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
          req.onerror = () => reject(req.error)
        }),
    )
    expect(await dumpIndexedDb(page)).toContain('TEST-E2E-PLANTED')
    await page.evaluate(() => indexedDB.deleteDatabase('zz-e2ee-judge'))
  })

  test('treść jest nieczytelna dla serwera i magazynu, a odzyskiwanie kodem przywraca historię', async ({
    page,
    browser,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')

    const secret = `TEST-E2E-${Date.now().toString(36)}`
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })

    // 1. Pierwsze otwarcie pokoju: tworzy tożsamość i pokazuje kod odzyskiwania dokładnie raz.
    const sealBlocked = await disableAutoRecoverySeal(page)
    await openRoom(page, isolated.roomId)
    const recoveryCode = await ackE2eeDialog(page, 20_000)
    await expect.poll(sealBlocked, { message: 'auto-odzysk zablokowany' }).toBeGreaterThanOrEqual(1)
    expect(recoveryCode, 'kod odzyskiwania pokazany przy pierwszej konfiguracji').toMatch(
      /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/,
    )
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })

    // 2. Wysyłka: treść widoczna lokalnie po odszyfrowaniu.
    await page.getByTestId('chat-composer-input').fill(secret)
    const [sendRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
      ),
      page.getByTestId('chat-send-btn').click(),
    ])
    expect(sendRes.status()).toBe(200)
    expect(sendRes.request().postData() ?? '', 'żądanie wysyłki nie zawiera jawnej treści').not.toContain(
      secret,
    )
    const stored = (await sendRes.json()) as {
      id: string
      body: string
      ciphertext: string
      key_version: number
    }
    expect(stored.body).toBe('')
    expect(stored.ciphertext.length).toBeGreaterThan(20)
    expect(stored.key_version).toBeGreaterThanOrEqual(1)
    await expect(page.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret)

    // 3. Serwer (API ze zwykłym tokenem) i lokalny magazyn nie zawierają jawnej treści.
    const apiRes = await request.get('/api/collections/chat_messages/records', {
      headers: { Authorization: auth.token },
      params: { filter: `id = "${stored.id}"` },
    })
    expect(apiRes.ok()).toBe(true)
    expect(await apiRes.text()).not.toContain(secret)
    expect(await dumpIndexedDb(page), 'IndexedDB (cache, kolejka, klucze) bez jawnej treści').not.toContain(
      secret,
    )
    // Kod odzyskiwania żyje tylko w pamięci do potwierdzenia zapisania (ADR-0060 pkt 7).
    expect(await dumpIndexedDb(page), 'IndexedDB bez kodu odzyskiwania').not.toContain(recoveryCode)
    const localStorageDump = await page.evaluate(() => JSON.stringify({ ...localStorage }))
    expect(localStorageDump, 'localStorage bez kodu odzyskiwania').not.toContain(recoveryCode)

    // 4. Przeładowanie: klucz jest w IndexedDB, więc historia czyta się bez dialogu.
    await page.reload()
    await expect(page.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret, { timeout: 15_000 })
    await expect(page.getByTestId('e2ee-dialog')).toHaveCount(0)

    // 5. Nowe urządzenie (czysty profil): nieblokujący pasek, dialog dopiero na żądanie;
    //    zły kod jest odrzucony, dobry odtwarza historię.
    const freshContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const fresh = await freshContext.newPage()
      await seedWebSession(fresh, auth, pilgrimageId)
      await openRoom(fresh, isolated.roomId)
      await expect(fresh.getByTestId('e2ee-recovery-banner')).toBeVisible({ timeout: 15_000 })
      await expect(fresh.getByTestId('e2ee-dialog')).toHaveCount(0)
      await fresh.getByTestId('e2ee-recover-open').click()
      const codeExpansion = fresh.getByTestId('e2ee-code-expansion')
      if (await codeExpansion.isVisible()) await codeExpansion.click()
      await expect(fresh.getByTestId('e2ee-code-input')).toBeVisible({ timeout: 15_000 })
      await expect(fresh.getByTestId('e2ee-recovery-code')).toHaveCount(0)

      await fresh.getByTestId('e2ee-code-input').fill('AAAAA-AAAAA-AAAAA-AAAAA')
      await fresh.getByTestId('e2ee-recover').click()
      await expect(fresh.getByTestId('e2ee-dialog')).toContainText('Niepoprawny kod odzyskiwania')
      await expect(fresh.getByTestId('e2ee-dialog')).toBeVisible()

      await fresh.getByTestId('e2ee-code-input').fill(recoveryCode!)
      await fresh.getByTestId('e2ee-recover').click()
      await expect(fresh.getByTestId('e2ee-dialog')).toHaveCount(0, { timeout: 20_000 })
      await expect(fresh.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret, { timeout: 20_000 })
    } finally {
      await freshContext.close()
    }
  })

  test('reset kodu szyfrowania z menu pokoju: nowy kod odzyskiwania różni się od starego', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    const sealBlocked = await disableAutoRecoverySeal(page)
    await openRoom(page, isolated.roomId)
    const firstCode = await ackE2eeDialog(page, 20_000)
    await expect.poll(sealBlocked, { message: 'auto-odzysk zablokowany' }).toBeGreaterThanOrEqual(1)
    expect(firstCode).toMatch(/^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })

    // Menu pokoju → reset kodu → potwierdzenie → nowy kod (bez starego w treści).
    await page.getByTestId('chat-room-actions-btn').click()
    await page.getByTestId('chat-room-e2ee-reset').click()
    await expect(page.getByTestId('e2ee-dialog')).toBeVisible()
    await page.getByTestId('e2ee-reset').click()
    await expect(page.getByTestId('e2ee-recovery-code')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('e2ee-ack-confirm')).toBeVisible()

    const secondCode = await ackE2eeDialog(page, 20_000)
    await expect
      .poll(sealBlocked, { message: 'drugie zapieczętowanie też zablokowane' })
      .toBeGreaterThanOrEqual(2)
    expect(secondCode).toMatch(/^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/)
    expect(secondCode).not.toBe(firstCode)
    await expect(page.getByTestId('e2ee-dialog')).toHaveCount(0, { timeout: 15_000 })
    // Jeśli inny członek pokoju (np. konto sztabowe z wcześniejszego scenariusza)
    // posiada już klucz epoki 1, po resecie tożsamości pokój zgodnie z ADR-0060
    // przechodzi w stan oczekiwania na przekazanie klucza; gdy brak innych kluczy — od razu `ready`.
    await expect(page.getByTestId('chat-e2ee-note')).toContainText(
      /Szyfrowane end-to-end|Czekam na klucz od uczestnika pokoju/,
      { timeout: 15_000 },
    )
  })

  test('usunięcie (ADR-0063): autor usuwa po potwierdzeniu, zostaje nagrobek bez szyfrogramu w API i magazynie', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')

    const secret = `TEST-E2E-USUN-${Date.now().toString(36)}`
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })

    await page.getByTestId('chat-composer-input').fill(secret)
    const [sendRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
      ),
      page.getByTestId('chat-send-btn').click(),
    ])
    const stored = (await sendRes.json()) as { id: string; ciphertext: string }
    const bubble = page.getByTestId(`chat-msg-${stored.id}`)
    await expect(bubble).toContainText(secret)

    // Menu wiadomości → Usuń → potwierdzenie (anulowanie niczego nie zmienia).
    await page.locator(`[data-testid="chat-msg-more-btn"][data-msg-id="${stored.id}"]`).click()
    await page.getByTestId('chat-action-delete').click()
    await page.getByTestId('chat-delete-cancel').click()
    await expect(bubble).toContainText(secret)
    await page.locator(`[data-testid="chat-msg-more-btn"][data-msg-id="${stored.id}"]`).click()
    await page.getByTestId('chat-action-delete').click()
    const [delRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/ordynariat/chat/messages/${stored.id}/delete`)),
      page.getByTestId('chat-delete-confirm').click(),
    ])
    expect(delRes.status()).toBe(200)
    await expect(bubble.getByTestId('chat-msg-deleted')).toContainText('Wiadomość usunięta')
    await expect(bubble).not.toContainText(secret)

    // API członka pokoju: nagrobek bez szyfrogramu; magazyn lokalny też go już nie ma.
    const apiRes = await request.get(`/api/collections/chat_messages/records/${stored.id}`, {
      headers: { Authorization: auth.token },
    })
    expect(apiRes.ok()).toBe(true)
    const tomb = (await apiRes.json()) as { deleted_at?: string; ciphertext?: string }
    expect(tomb.deleted_at).toBeTruthy()
    expect(tomb.ciphertext ?? '').toBe('')
    await expect
      .poll(() => dumpIndexedDb(page), { message: 'IndexedDB bez szyfrogramu usuniętej wiadomości' })
      .not.toContain(stored.ciphertext)

    // Twarde DELETE przez API jest zabronione także dla autora.
    const hard = await request.delete(`/api/collections/chat_messages/records/${stored.id}`, {
      headers: { Authorization: auth.token },
    })
    expect([403, 404]).toContain(hard.status())

    // Po przeładowaniu nagrobek zostaje (cache i serwer zgodne).
    await page.reload()
    await expect(page.getByTestId(`chat-msg-${stored.id}`).getByTestId('chat-msg-deleted')).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByText(secret)).toHaveCount(0)
  })

  test('grupy wzmianek (ADR-0063): @tag rozwija się do członków grupy, a serwer odrzuca obcych', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    const admin = requireDemo(await demoLogin(request, 'admin'), 'demo-login admina')
    const tag = `autokar-${Date.now().toString(36).slice(-4)}`
    const created = await request.post('/api/collections/chat_mention_groups/records', {
      headers: { Authorization: admin.token },
      data: { room: isolated.roomId, tag, members: [auth.record.id] },
    })
    expect(created.status()).toBe(200)

    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)

    await page.getByTestId('chat-composer-input').fill(`@${tag} zbiórka o 7:00`)
    const [sendRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
      ),
      page.getByTestId('chat-send-btn').click(),
    ])
    expect(sendRes.status()).toBe(200)
    const stored = (await sendRes.json()) as { mentions: string[] }
    expect(stored.mentions).toEqual([auth.record.id])

    // Serwer odfiltrowuje identyfikatory spoza pokoju, nawet gdy klient je dośle.
    const forged = await request.post('/api/collections/chat_messages/records', {
      headers: { Authorization: auth.token },
      data: {
        room: isolated.roomId,
        pilgrimage: pilgrimageId,
        type: 'text',
        body: '',
        mentions: ['all', 'obcy-uzytkownik', auth.record.id],
        ciphertext: Buffer.from(`ct-${'z'.repeat(40)}`).toString('base64'),
        iv: Buffer.from('123456789012').toString('base64'),
        key_version: 1,
      },
    })
    if (forged.ok()) {
      const row = (await forged.json()) as { mentions: string[] }
      expect(row.mentions).not.toContain('obcy-uzytkownik')
    }
  })

  test('wyszukiwanie (ADR-0063): znajduje odszyfrowaną wiadomość bez diakrytyków, zapytanie nie idzie do sieci', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)

    const marker = Date.now().toString(36)
    const ids: string[] = []
    for (const text of [`Zbiórka ${marker} przy bramie`, 'Obiad w schronisku']) {
      await page.getByTestId('chat-composer-input').fill(text)
      const [res] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
        ),
        page.getByTestId('chat-send-btn').click(),
      ])
      ids.push(((await res.json()) as { id: string }).id)
    }

    const urls: string[] = []
    page.on('request', (r) => urls.push(r.url() + (r.postData() || '')))
    await page.getByTestId('chat-room-actions-btn').click()
    await page.getByTestId('chat-room-search').click()
    await page.locator('input[data-testid="chat-search-input"]').fill(`zbiorka ${marker}`)
    const hit = page.getByTestId(`chat-search-result-${ids[0]}`)
    await expect(hit).toContainText(`Zbiórka ${marker}`)
    await expect(page.getByTestId(`chat-search-result-${ids[1]}`)).toHaveCount(0)
    await hit.click()
    await expect(page.locator('.chat-msg-row--highlight').getByTestId(`chat-msg-${ids[0]}`)).toBeVisible()

    // Starsze strony: pokój ma 2 wiadomości, więc serwer zwraca pustą stronę i przycisk znika.
    await page.getByTestId('chat-room-actions-btn').click()
    await page.getByTestId('chat-room-search').click()
    const [olderRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'GET',
      ),
      page.getByTestId('chat-search-older').click(),
    ])
    expect(olderRes.status()).toBe(200)
    await expect(page.getByTestId('chat-search-older')).toHaveCount(0)
    expect(urls.filter((u) => u.includes(marker))).toEqual([])
  })

  for (const mode of ['karta', 'PWA'] as const) {
    test(`push o wzmiance (ADR-0063 pkt 4, ${mode}): Service Worker odszyfrowuje podgląd kluczem z urządzenia`, async ({
      page,
      request,
      context,
      browserName,
    }, testInfo) => {
      test.skip(
        browserName !== 'chromium' || testInfo.project.name !== 'chromium',
        'CDP push tylko w Chromium',
      )
      test.slow()
      const auth = requireDemo(await demoLogin(request), 'demo-login')
      const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
      const isolated = requireDemo(
        await createIsolatedRoom(request, auth, pilgrimageId),
        'izolowany pokój E2EE (demo admin)',
      )
      cleanupRoom = isolated.cleanup

      await seedWebSession(page, auth, pilgrimageId)
      await openRoom(page, isolated.roomId)
      await ackE2eeDialog(page, 20_000)
      const cdp = await context.newCDPSession(page)
      if (mode === 'PWA') {
        // Headless Chromium nie emuluje `display-mode` (CDP ignoruje tę cechę), więc sprawdzamy
        // warunki instalacji: manifest `standalone` i strona kontrolowana przez Service Worker.
        const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href')
        const manifest = (await (await request.get(new URL(manifestHref!, page.url()).href)).json()) as {
          display?: string
        }
        expect(manifest.display).toBe('standalone')
        await page.reload()
        await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
      }

      const text = `@wszyscy zbiórka przy bramie ${Date.now().toString(36)}`
      await page.getByTestId('chat-composer-input').fill(text)
      const [res] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
        ),
        page.getByTestId('chat-send-btn').click(),
      ])
      const stored = (await res.json()) as {
        ciphertext: string
        iv: string
        key_version: number
        author: string
      }

      // Ładunek dokładnie taki, jaki zbuduje push-worker z wiersza kolejki wzmianki.
      const payload = chatPayload({
        user: auth.record.id,
        room: isolated.roomId,
        title: 'Wzmianka: Pokój',
        body: 'Nowa wzmianka w Pokój',
        url: `/chat/${isolated.roomId}`,
        cipher_preview: {
          ciphertext: stored.ciphertext,
          iv: stored.iv,
          version: stored.key_version,
          author: stored.author,
        },
      }) as string
      expect(payload).not.toContain('zbiórka')

      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
      const registrations: Array<{ registrationId: string; scopeURL: string }> = []
      cdp.on('ServiceWorker.workerRegistrationUpdated', (e: { registrations: typeof registrations }) =>
        registrations.push(...e.registrations),
      )
      await cdp.send('ServiceWorker.enable')
      await expect.poll(() => registrations.length).toBeGreaterThan(0)
      const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
      await sw.evaluate(() => {
        const g = self as unknown as {
          __shown: Array<{ title: string; body: string; url: string }>
          registration: { showNotification: (t: string, o: NotificationOptions) => Promise<void> }
        }
        g.__shown = []
        g.registration.showNotification = async (title, opts) => {
          g.__shown.push({ title, body: String(opts.body), url: String((opts.data as { url: string }).url) })
        }
      })
      const origin = new URL(page.url()).origin
      await cdp.send('ServiceWorker.deliverPushMessage', {
        origin,
        registrationId: registrations[0]!.registrationId,
        data: payload,
      })
      await expect
        .poll(() => sw.evaluate(() => (self as unknown as { __shown: unknown[] }).__shown))
        .toEqual([{ title: 'Wzmianka: Pokój', body: text, url: `/chat/${isolated.roomId}` }])
    })
  }

  test('ankieta: karta pojawia się raz, choć realtime wyprzedza odpowiedź POST (#364)', async ({
    page,
    request,
  }) => {
    const auth = requireDemo(await demoLogin(request), 'demo-login')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    expect(isolated).toBeTruthy()
    cleanupRoom = isolated.cleanup
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    // Subskrypcja SSE gotowa przed utworzeniem ankiety — inaczej wyścig nie wystąpi.
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/realtime') && r.request().method() === 'POST'),
      openRoom(page, isolated.roomId),
    ])
    await ackE2eeDialog(page, 20_000)
    const q = `Ankieta ${Date.now().toString(36)}`
    await page.getByTestId('chat-composer-add').click()
    await page.getByTestId('chat-poll-btn').click()
    await page.getByLabel('Pytanie ankiety').fill(q)
    await page.getByLabel('Opcja 1').fill('Rano')
    await page.getByLabel('Opcja 2').fill('Wieczorem')
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: 'Utwórz ankietę' }).last().click(),
    ])
    await expect(page.locator('[data-testid="poll-option"]').first()).toBeVisible({ timeout: 10_000 })
    await expect.poll(() => page.locator('[data-testid="poll-option"]').count(), { timeout: 5_000 }).toBe(2)
  })

  test('czat 5 osób (#364): klucz trafia do wszystkich, każdy odszyfrowuje, serwer ma szyfrogram, usunięcie i @wszyscy u wszystkich', async ({
    page,
    browser,
    request,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'scenariusz wielu kontekstów tylko w Chromium')
    test.setTimeout(300_000)
    const auth = requireDemo(await demoLogin(request), 'demo-login')
    const adminAuth = requireDemo(await demoLogin(request, 'admin'), 'demo-login admina')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    const admin = { Authorization: adminAuth.token }
    const roomRec = (await (
      await request.get(`/api/collections/chat_rooms/records/${isolated.roomId}`, { headers: admin })
    ).json()) as { group: string }

    // Czterech dodatkowych uczestników (fikcyjne konta example.com, logowanie kodem OTP).
    const others: DemoAuthResult[] = []
    const participantIds: string[] = []
    // Sprzątanie od razu: także przy błędzie w połowie zapisów.
    const prevCleanup = cleanupRoom
    cleanupRoom = async () => {
      for (const id of participantIds) {
        await request.delete(`/api/collections/participants/records/${id}`, { headers: admin })
      }
      await prevCleanup?.()
    }
    for (let i = 1; i <= 4; i++) {
      const s = await apiLogin(request, `e2e-piatka-${i}@example.com`)
      // Pozostałość po przerwanym przebiegu blokowałaby unikalny zapis (user, pielgrzymka).
      const stale = (await (
        await request.get('/api/collections/participants/records', {
          headers: admin,
          params: { filter: `user="${s.user.id}" && pilgrimage="${pilgrimageId}"` },
        })
      ).json()) as { items: Array<{ id: string }> }
      for (const row of stale.items) {
        await request.delete(`/api/collections/participants/records/${row.id}`, { headers: admin })
      }
      const enrolled = await request.post('/api/collections/participants/records', {
        headers: admin,
        data: {
          user: s.user.id,
          pilgrimage: pilgrimageId,
          group: roomRec.group,
          first_name: 'Osoba',
          last_name: `Testowa${i}`,
          email: s.user.email,
          phone: '600100200',
          consent_processing: true,
          consent_version: '2026-12-14-v2',
          status: 'confirmed',
        },
      })
      expect(enrolled.status(), await enrolled.text()).toBe(200)
      participantIds.push(((await enrolled.json()) as { id: string }).id)
      others.push({ token: s.token, record: { id: s.user.id, email: s.user.email, role: s.user.role } })
    }

    const marker = Date.now().toString(36)
    // A: zakłada klucz pokoju i pisze pierwszą wiadomość.
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await page.getByTestId('chat-composer-input').fill(`Start ${marker}`)
    const [firstRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
      ),
      page.getByTestId('chat-send-btn').click(),
    ])
    const first = (await firstRes.json()) as { id: string }

    // B–E: wchodzą do pokoju (publikują klucz publiczny i czekają na klucz pokoju).
    const contexts = await Promise.all(
      others.map(() => browser.newContext({ viewport: { width: 390, height: 844 } })),
    )
    try {
      const pages: Page[] = []
      for (let i = 0; i < others.length; i++) {
        const p = await contexts[i]!.newPage()
        await seedWebSession(p, others[i]!, pilgrimageId)
        await p.goto(`/chat/${isolated.roomId}`)
        await ackE2eeDialog(p, 20_000)
        pages.push(p)
      }
      // A otwiera pokój ponownie i opakowuje klucz dla nowych członków.
      await page.reload()
      for (const p of pages) {
        await expect(p.getByText(`Start ${marker}`)).toBeVisible({ timeout: 60_000 })
      }

      // Każdy pisze; wszyscy widzą wszystko (realtime + odszyfrowanie).
      for (let i = 0; i < pages.length; i++) {
        await pages[i]!.getByTestId('chat-composer-input').fill(`Od ${i + 1} ${marker}`)
        await pages[i]!.getByTestId('chat-send-btn').click()
      }
      for (const p of [page, ...pages]) {
        for (let i = 0; i < pages.length; i++) {
          await expect(p.getByText(`Od ${i + 1} ${marker}`)).toBeVisible({ timeout: 30_000 })
        }
      }

      // Serwer (API sztabu) ma tylko szyfrogram.
      const rows = (await (
        await request.get(
          `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room="${isolated.roomId}"`)}&perPage=50`,
          { headers: admin },
        )
      ).json()) as { items: Array<{ body: string; ciphertext: string }> }
      expect(rows.items.length).toBeGreaterThanOrEqual(5)
      expect(JSON.stringify(rows.items)).not.toContain(marker)

      // Wyszukiwanie u B znajduje wiadomość od D.
      const b = pages[0]!
      await b.getByTestId('chat-room-actions-btn').click()
      await b.getByTestId('chat-room-search').click()
      await b.locator('input[data-testid="chat-search-input"]').fill(`od 3 ${marker}`)
      await expect(b.locator('[data-testid^="chat-search-result-"]')).toHaveCount(1)
      await b.getByTestId('chat-search-close').click()

      // A usuwa pierwszą wiadomość — nagrobek u wszystkich.
      await page.locator(`[data-testid="chat-msg-more-btn"][data-msg-id="${first.id}"]`).click()
      await page.getByTestId('chat-action-delete').click()
      await page.getByTestId('chat-delete-confirm').click()
      for (const p of pages) {
        await expect(p.getByTestId(`chat-msg-${first.id}`).getByTestId('chat-msg-deleted')).toBeVisible({
          timeout: 30_000,
        })
        await expect(p.getByText(`Start ${marker}`)).toHaveCount(0)
      }

      // B–E są na liście pokoi; A pisze @wszyscy — znacznik wzmianki pojawia się u każdego na żywo.
      for (const p of pages) {
        // Czekamy na subskrypcję SSE listy — inaczej wiadomość mogłaby wyprzedzić połączenie.
        await Promise.all([
          p.waitForResponse((r) => r.url().includes('/api/realtime') && r.request().method() === 'POST'),
          p.goto('/chat'),
        ])
        await expect(p.getByTestId(`chat-badge-mention-${isolated.roomId}`)).toHaveCount(0)
      }
      await page.getByTestId('chat-composer-input').fill(`@wszyscy zbiórka ${marker}`)
      await page.getByTestId('chat-send-btn').click()
      for (const p of pages) {
        await expect(p.getByTestId(`chat-badge-mention-${isolated.roomId}`)).toBeVisible({ timeout: 30_000 })
      }
    } finally {
      await Promise.all(contexts.map((c) => c.close()))
    }
  })

  test('drugi członek dostaje klucz od pierwszego i czyta historię; osoba spoza pokoju widzi no_access', async ({
    page,
    browser,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')
    const adminAuth = requireDemo(await demoLogin(request, 'admin'), 'demo-login admina')

    const secret = `TEST-E2E-DWIE-OSOBY-${Date.now().toString(36)}`
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    const adminHeaders = { Authorization: adminAuth.token }
    // Punkt wyjścia: admin to superadmin BEZ przypisania, więc nie jest członkiem pokoi.
    await request.patch(`/api/collections/users/records/${adminAuth.record.id}`, {
      headers: adminHeaders,
      data: { assigned_pilgrimage: '' },
    })

    // 1. Pielgrzym zakłada klucze pokoju i wysyła wiadomość.
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })
    await page.getByTestId('chat-composer-input').fill(secret)
    await page.getByTestId('chat-send-btn').click()
    await expect(page.getByText(secret)).toBeVisible({ timeout: 15_000 })

    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    try {
      const adminPage = await adminCtx.newPage()
      await seedAdminSession(adminPage, adminAuth, pilgrimageId)

      // 2. Superadmin bez członkostwa: uczciwy komunikat, brak treści, brak „braku sieci".
      await adminPage.goto(`/admin/komunikacja/${isolated.roomId}`)
      await ackE2eeDialog(adminPage, 20_000)
      await expect(adminPage.getByTestId('chat-e2ee-note')).toContainText(
        'Nie jesteś członkiem tego pokoju',
        {
          timeout: 15_000,
        },
      )
      await expect(adminPage.getByText(secret)).toHaveCount(0)

      // 3. Admin zostaje sztabem pielgrzymki (członkiem pokoju) i czeka na klucz.
      await assignStaffToPilgrimage(
        request,
        { ...adminAuth, record: { ...adminAuth.record, assigned_pilgrimage: '' } },
        pilgrimageId,
      )
      await adminPage.reload()
      await expect(adminPage.getByTestId('chat-e2ee-note')).toContainText('Czekam na klucz', {
        timeout: 15_000,
      })
      await expect(adminPage.getByText(secret)).toHaveCount(0)

      // 4. Pielgrzym (posiadacz klucza) otwiera pokój ponownie i opakowuje klucz dla admina.
      await page.reload()
      await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
        timeout: 15_000,
      })

      // 5. Admin odbiera klucz (ponowienie co 10 s) i czyta historię; serwer nigdy nie widział treści.
      await expect(adminPage.getByText(secret)).toBeVisible({ timeout: 45_000 })
      await expect(adminPage.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end')
    } finally {
      await adminCtx.close()
    }
  })

  test('załączniki (ADR-0062): serwer i magazyn mają tylko szyfrogram, uczestnik widzi oryginał', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request), 'demo-login')

    const marker = `TEST-E2E-ATT-${Date.now().toString(36)}`
    const fileName = `Notatka ${marker}.txt`
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE (demo admin)',
    )
    cleanupRoom = isolated.cleanup
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })

    // 1. Wysyłka dokumentu i zdjęcia (zdjęcie dostaje zaszyfrowaną miniaturę z urządzenia).
    await page.locator('input[type="file"][multiple]').setInputFiles([
      { name: fileName, mimeType: 'text/plain', buffer: Buffer.from(marker.repeat(50)) },
      { name: `foto-${marker}.png`, mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') },
    ])
    const [sendRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
      ),
      page.getByTestId('chat-send-btn').click(),
    ])
    expect(sendRes.status()).toBe(200)
    const upload = sendRes.request().postDataBuffer()?.toString('latin1') ?? ''
    expect(upload, 'multipart bez treści i nazw plików').not.toContain(marker)
    const stored = (await sendRes.json()) as {
      id: string
      type: string
      attachments: string[]
      ciphertext: string
    }
    expect(stored.type).toBe('file')
    expect(stored.ciphertext.length).toBeGreaterThan(20)
    expect([...stored.attachments].sort()).toEqual([
      expect.stringMatching(/^file0_[a-z0-9]{10}\.bin$/),
      expect.stringMatching(/^file1_[a-z0-9]{10}\.bin$/),
      expect.stringMatching(/^thumb1_[a-z0-9]{10}\.bin$/),
    ])

    // 2. Plik w magazynie (pobrany przez API z tokenem pliku) to szyfrogram.
    const tokenRes = await request.post('/api/files/token', { headers: { Authorization: auth.token } })
    const fileToken = ((await tokenRes.json()) as { token: string }).token
    const file0 = stored.attachments.find((n) => n.startsWith('file0_'))!
    const rawRes = await request.get(`/api/files/chat_messages/${stored.id}/${file0}?token=${fileToken}`)
    expect(rawRes.ok()).toBe(true)
    const raw = await rawRes.body()
    expect(raw.length, 'szyfrogram = treść + 16 B znacznika GCM').toBe(marker.length * 50 + 16)
    expect(raw.toString('latin1')).not.toContain(marker)

    // 3. Uczestnik widzi nazwę z koperty i odszyfrowaną treść (objectURL), zdjęcie z miniatury.
    const bubble = page.getByTestId(`chat-msg-${stored.id}`)
    await expect(bubble.getByTestId('chat-att-file')).toContainText(fileName, { timeout: 15_000 })
    const href = await bubble.getByTestId('chat-file-download-btn').getAttribute('href')
    expect(href).toMatch(/^blob:/)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      bubble.getByTestId('chat-file-download-btn').click(),
    ])
    expect(download.suggestedFilename()).toBe(fileName)
    expect(readFileSync(await download.path(), 'utf8')).toBe(marker.repeat(50))
    await expect(bubble.locator('[data-testid="chat-att-image"] img')).toHaveAttribute('src', /^blob:/)
    await expect(bubble).not.toContainText('.bin')

    // 4. Po przeładowaniu działa z cache (koperta zaszyfrowana); IndexedDB bez treści i nazw plików.
    await page.reload()
    await expect(page.getByTestId(`chat-msg-${stored.id}`).getByTestId('chat-att-file')).toContainText(
      fileName,
      {
        timeout: 15_000,
      },
    )
    expect(await dumpIndexedDb(page), 'IndexedDB bez treści i nazw załączników').not.toContain(marker)
  })
})

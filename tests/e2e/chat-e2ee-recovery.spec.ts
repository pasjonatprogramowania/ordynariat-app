/**
 * Wielowarstwowy odzysk kluczy E2E i parowanie urządzeń kodem QR (ADR-0120, #724).
 * Scenariusze na żywym stosie (Playwright + PocketBase):
 *  1. Wyczyszczenie danych przeglądarki na jednym telefonie + ponowne logowanie OTP.
 *  2. Logowanie na drugim urządzeniu (czysty profil) przez samo OTP.
 *  3. Odkodowanie na komputerze kodem QR zatwierdzonym przez zalogowany telefon + jednorazowość.
 *  4. Ścieżka ostateczności: tryb ścisły + 20-znakowy kod awaryjny.
 *  5. Weryfikacja bezpieczeństwa (oracle): szyfrogram w API, 403 bez świeżego OTP i dla cudzego konta.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { wrapPairingPayload } from '../../packages/shared/src/crypto/chatCrypto'
import { findPilgrimageId, loginAs } from './helpers/auth'
import { ackE2eeDialog, openCodeInput } from './helpers/e2ee'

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

const CODE_REGEX = /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/

type DemoKind = 'user' | 'admin' | 'opiekun'

const demoEmail = (kind: DemoKind = 'user'): string => ['demo', `${kind}.pl`].join('@')

const demoLogin = async (
  request: APIRequestContext,
  kind: DemoKind = 'user',
): Promise<DemoAuthResult | null> => {
  const res = await request.post('/api/ordynariat/demo-login', {
    data: { email: demoEmail(kind), code: '12345' },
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

const serializeWebUser = (auth: DemoAuthResult): string =>
  JSON.stringify({
    id: auth.record.id,
    email: auth.record.email,
    role: auth.record.role,
    name: auth.record.name || '',
    isSuperadmin: Boolean(auth.record.is_superadmin),
    assignedPilgrimage: auth.record.assigned_pilgrimage || '',
    guardianGroup: auth.record.guardian_group || '',
    demoAllPilgrimages: Boolean(auth.record.demo_all_pilgrimages),
  })

const seedWebSession = async (page: Page, auth: DemoAuthResult, pilgrimageId: string): Promise<void> => {
  await page.addInitScript(
    ([token, user, pgId]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', pgId)
    },
    [auth.token, serializeWebUser(auth), pilgrimageId] as const,
  )
}

/** Jednorazowy zapis sesji (bez addInitScript), żeby późniejsze wyczyszczenie storage faktycznie wylogowało. */
const seedWebSessionOnce = async (page: Page, auth: DemoAuthResult, pilgrimageId: string): Promise<void> => {
  await page.goto('/modlitwy')
  await page.evaluate(
    ([token, user, pgId]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      localStorage.setItem('ordynariat:pilgrimage', pgId)
    },
    [auth.token, serializeWebUser(auth), pilgrimageId] as const,
  )
}

interface IsolatedRoom {
  roomId: string
  groupId: string
  cleanup: () => Promise<void>
}

/**
 * Izolowany pokój tylko na jeden przebieg (deterministyczny start bez pozostałości po innych specach).
 *
 * `kind: 'user'` przenosi uczestnika do nowej grupy; `kind: 'opiekun'` ustawia opiekunowi
 * `guardian_group` i `assigned_pilgrimage` na tę grupę i pielgrzymkę (reguły dostępu
 * `chat_rooms`, `chat_messages` i kluczy pokoju wymagają obu pól). Sprzątanie przywraca
 * poprzednie wartości także po błędzie scenariusza.
 */
const createIsolatedRoom = async (
  request: APIRequestContext,
  member: DemoAuthResult,
  pilgrimageId: string,
  kind: 'user' | 'opiekun' = 'user',
): Promise<IsolatedRoom | null> => {
  const admin = await demoLogin(request, 'admin')
  if (!admin) return null
  const headers = { Authorization: admin.token }
  const group = (await (
    await request.post('/api/collections/groups/records', {
      headers,
      data: {
        pilgrimage: pilgrimageId,
        name: `Grupa E2EE-R ${Date.now().toString(36)}`,
        color: '#2E7D32',
        sort_order: 99,
      },
    })
  ).json()) as { id: string }

  let restoreMembership = async (): Promise<void> => {}
  try {
    if (kind === 'opiekun') {
      const originalGroup = member.record.guardian_group ?? ''
      const originalPilgrimage = member.record.assigned_pilgrimage ?? ''
      const patched = await request.patch(`/api/collections/users/records/${member.record.id}`, {
        headers,
        data: { guardian_group: group.id, assigned_pilgrimage: pilgrimageId },
      })
      expect(patched.ok(), 'przypisanie opiekuna do grupy').toBe(true)
      restoreMembership = async () => {
        await request.patch(`/api/collections/users/records/${member.record.id}`, {
          headers,
          data: { guardian_group: originalGroup, assigned_pilgrimage: originalPilgrimage },
        })
      }
    } else {
      const filter = encodeURIComponent(`user = "${member.record.id}" && pilgrimage = "${pilgrimageId}"`)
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
      restoreMembership = async () => {
        await request.patch(`/api/collections/participants/records/${participant.id}`, {
          headers,
          data: { group: originalGroup },
        })
      }
    }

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
      groupId: group.id,
      cleanup: async () => {
        await restoreMembership()
        await request.delete(`/api/collections/groups/records/${group.id}`, { headers })
      },
    }
  } catch (error) {
    await restoreMembership()
    await request.delete(`/api/collections/groups/records/${group.id}`, { headers })
    throw error
  }
}

const openRoom = async (page: Page, roomId: string): Promise<void> => {
  await page.goto(`/chat/${roomId}`)
  await expect(page.getByTestId('chat-composer-input')).toBeVisible({ timeout: 15_000 })
}

const sendEncryptedMessage = async (
  page: Page,
  text: string,
): Promise<{ id: string; body: string; ciphertext: string; key_version: number }> => {
  await page.getByTestId('chat-composer-input').fill(text)
  const [sendRes] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/api/collections/chat_messages/records') && r.request().method() === 'POST',
    ),
    page.getByTestId('chat-send-btn').click(),
  ])
  expect(sendRes.status()).toBe(200)
  const stored = (await sendRes.json()) as {
    id: string
    body: string
    ciphertext: string
    key_version: number
  }
  await expect(page.getByTestId(`chat-msg-${stored.id}`)).toContainText(text, { timeout: 15_000 })
  return stored
}

const wipeBrowserStorage = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    localStorage.clear()
    sessionStorage.clear()
    const dbs = (await indexedDB.databases?.()) ?? []
    await Promise.all(
      dbs
        .map((info) => info.name)
        .filter((name): name is string => Boolean(name))
        .map(
          (name) =>
            new Promise<void>((resolve, reject) => {
              const req = indexedDB.deleteDatabase(name)
              req.onsuccess = () => resolve()
              req.onerror = () =>
                reject(new Error(`nie udało się usunąć IndexedDB ${name}: ${req.error?.message ?? 'błąd'}`))
              req.onblocked = () =>
                reject(new Error(`IndexedDB ${name} zablokowana przez otwarte połączenie`))
            }),
        ),
    )
    const left = ((await indexedDB.databases?.()) ?? [])
      .map((info) => info.name)
      .filter((name): name is string => Boolean(name))
    if (left.length > 0) throw new Error(`IndexedDB nie wyczyszczona: ${left.join(', ')}`)
  })
}

const readEmergencyCodeFromSettings = async (page: Page): Promise<string> => {
  await page.goto('/ustawienia')
  await expect(page.getByTestId('chat-security-card')).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('chat-security-code-btn').click()
  const codeEl = page.getByTestId('chat-security-code')
  await expect(codeEl).toBeVisible({ timeout: 15_000 })
  const code = (await codeEl.innerText()).trim()
  expect(code).toMatch(CODE_REGEX)
  await page.getByTestId('chat-security-code-done').click()
  await expect(codeEl).toBeHidden()
  return code
}

test.describe('Wielowarstwowy odzysk kluczy E2E i parowanie QR (ADR-0120, #724)', () => {
  // Bez trybu serial: playwright.config.ts ma workers: 1 i fullyParallel: false,
  // więc scenariusze i tak idą po kolei w jednym workerze, a porażka jednego
  // nie ukrywa już pozostałych (2-5 nigdy nie ruszyły w CI).
  let cleanupRoom: (() => Promise<void>) | null = null

  test.afterEach(async () => {
    if (cleanupRoom) {
      await cleanupRoom()
      cleanupRoom = null
    }
  })

  test('1. wyczyszczenie IndexedDB i storage na jednym telefonie + ponowne logowanie OTP odzyskuje historię automatycznie', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request, 'user'), 'demo-login user')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE',
    )
    cleanupRoom = isolated.cleanup
    const secret = `E2EE-WIPE-${Date.now().toString(36)}`

    await page.setViewportSize({ width: 390, height: 844 })
    await seedWebSessionOnce(page, auth, pilgrimageId)
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })
    const stored = await sendEncryptedMessage(page, secret)

    // Symulacja usunięcia aplikacji / wyczyszczenia danych przeglądarki.
    // addInitScript wiąże się z jedną kartą: zamykamy ją (zwalnia połączenia z IndexedDB),
    // a nowa karta w tym samym profilu nie dostaje już wstrzykniętej sesji.
    const context = page.context()
    await page.close()
    const reopened = await context.newPage()
    await reopened.setViewportSize({ width: 390, height: 844 })
    // Plik statyczny z public: aplikacja nie startuje, więc nic nie otwiera IndexedDB.
    await reopened.goto('/early-theme.js')
    await wipeBrowserStorage(reopened)
    await loginAs(reopened, demoEmail('user'))
    await reopened.evaluate((pid) => localStorage.setItem('ordynariat:pilgrimage', pid), pilgrimageId)

    await openRoom(reopened, isolated.roomId)
    await expect(reopened.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret, { timeout: 20_000 })
    await expect(reopened.getByTestId('e2ee-dialog')).toHaveCount(0)
    await expect(reopened.getByTestId('e2ee-recovery-banner')).toHaveCount(0)
  })

  test('2. logowanie na drugim urządzeniu przez samo OTP odczytuje historię bez wpisywania kodu', async ({
    page,
    browser,
    request,
  }) => {
    test.slow()
    // Konto demo admina aplikacja pielgrzyma odsyła do panelu (ADR-0090), a na
    // koncie `user` ciąży cooldown OTP po scenariuszu 1 - zostaje opiekun,
    // który po zalogowaniu zostaje w aplikacji pielgrzyma.
    const guardian = requireDemo(await demoLogin(request, 'opiekun'), 'demo-login opiekun')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, guardian, pilgrimageId, 'opiekun'),
      'izolowany pokój E2EE',
    )
    cleanupRoom = isolated.cleanup
    const secret = `E2EE-DEV2-${Date.now().toString(36)}`
    // demoLogin przy każdym logowaniu przywraca opiekunowi pierwszą grupę pielgrzymki
    // (apps/api/hooks/demoLogin.pb.js), więc sesja przeglądarki dostaje grupę ustawioną przez admina.
    const guardianSession: DemoAuthResult = {
      ...guardian,
      record: {
        ...guardian.record,
        guardian_group: isolated.groupId,
        assigned_pilgrimage: pilgrimageId,
      },
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await seedWebSession(page, guardianSession, pilgrimageId)
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })
    const stored = await sendEncryptedMessage(page, secret)

    const freshContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const fresh = await freshContext.newPage()
      // Prawdziwy OTP (nie demo-login): tylko świeże uwierzytelnienie OTP pozwala
      // odpieczętować kopię klucza automatycznie, bez wpisywania kodu odzyskiwania.
      await loginAs(fresh, demoEmail('opiekun'))
      await fresh.evaluate((pid) => localStorage.setItem('ordynariat:pilgrimage', pid), pilgrimageId)
      await openRoom(fresh, isolated.roomId)
      await expect(fresh.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret, { timeout: 20_000 })
      await expect(fresh.getByTestId('e2ee-dialog')).toHaveCount(0)
      await expect(fresh.getByTestId('e2ee-recovery-banner')).toHaveCount(0)
    } finally {
      await freshContext.close()
    }
  })

  test('3. odkodowanie czatu na komputerze kodem QR zatwierdzonym przez telefon + jednorazowość', async ({
    page,
    browser,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request, 'user'), 'demo-login user')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE',
    )
    cleanupRoom = isolated.cleanup
    const secret = `E2EE-QR-${Date.now().toString(36)}`

    // Kontekst A (zalogowany telefon z kluczem E2E)
    await page.setViewportSize({ width: 390, height: 844 })
    await seedWebSessionOnce(page, auth, pilgrimageId)
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })
    const stored = await sendEncryptedMessage(page, secret)
    const emergencyCode = await readEmergencyCodeFromSettings(page)

    // Kontekst B (komputer bez świeżego OTP i bez klucza w IndexedDB)
    const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    try {
      const desktop = await desktopContext.newPage()
      await seedWebSession(desktop, auth, pilgrimageId)
      await openRoom(desktop, isolated.roomId)
      await expect(desktop.getByTestId('e2ee-recovery-banner')).toBeVisible({ timeout: 15_000 })
      await desktop.getByTestId('e2ee-recover-open').click()
      await expect(desktop.getByTestId('e2ee-qr-unlock-btn')).toBeVisible({ timeout: 15_000 })

      const [pairingRes] = await Promise.all([
        desktop.waitForResponse(
          (r) =>
            r.url().includes('/api/ordynariat/chat/e2ee/pairings') &&
            !r.url().includes('/approve') &&
            !r.url().includes('/consume') &&
            r.request().method() === 'POST',
        ),
        desktop.getByTestId('e2ee-qr-unlock-btn').click(),
      ])
      expect(pairingRes.status()).toBe(201)
      const reqBody = JSON.parse(pairingRes.request().postData() ?? '{}') as { ephemeralPub: string }
      const pairing = (await pairingRes.json()) as { id: string; verifyCode: string }

      await expect(desktop.getByTestId('e2ee-qr-unlock-dialog')).toBeVisible({ timeout: 15_000 })
      await expect(desktop.getByTestId('e2ee-qr-image')).toBeVisible()
      await expect(desktop.getByTestId('e2ee-qr-verify-code')).toContainText(pairing.verifyCode)

      // Telefon szyfruje swój kod awaryjny pod efemeryczny klucz komputera i zatwierdza parowanie.
      const wrappedPayload = await wrapPairingPayload(emergencyCode, reqBody.ephemeralPub, {
        pairingId: pairing.id,
        userId: auth.record.id,
      })
      const approveRes = await request.post(`/api/ordynariat/chat/e2ee/pairings/${pairing.id}/approve`, {
        headers: { Authorization: auth.token },
        data: { verifyCode: pairing.verifyCode, wrappedPayload },
      })
      expect(approveRes.ok()).toBe(true)

      await expect(desktop.getByTestId('e2ee-qr-unlock-dialog')).toBeHidden({ timeout: 15_000 })
      await expect(desktop.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret, { timeout: 20_000 })

      // Jednorazowość: drugie pobranie tego samego parowania musi zostać odrzucone.
      const replayRes = await request.post(`/api/ordynariat/chat/e2ee/pairings/${pairing.id}/consume`, {
        headers: { Authorization: auth.token },
        data: {},
      })
      expect([404, 410]).toContain(replayRes.status())
    } finally {
      await desktopContext.close()
    }
  })

  test('4. ścieżka ostateczności: tryb ścisły wyłącza auto-odzysk, a 20-znakowy kod przywraca historię', async ({
    page,
    browser,
    request,
  }) => {
    test.slow()
    const auth = requireDemo(await demoLogin(request, 'user'), 'demo-login user')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, auth, pilgrimageId),
      'izolowany pokój E2EE',
    )
    cleanupRoom = isolated.cleanup
    const secret = `E2EE-STRICT-${Date.now().toString(36)}`

    await page.setViewportSize({ width: 390, height: 844 })
    await seedWebSessionOnce(page, auth, pilgrimageId)
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })
    const stored = await sendEncryptedMessage(page, secret)

    const emergencyCode = await readEmergencyCodeFromSettings(page)
    await page.getByTestId('chat-security-advanced').click()
    await page.getByTestId('chat-security-disable-auto').click()
    const [disableRes] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/ordynariat/chat/e2ee/auto-recovery') && r.request().method() === 'DELETE',
      ),
      page.getByTestId('chat-security-disable-confirm').click(),
    ])
    expect(disableRes.ok()).toBe(true)

    const freshContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const fresh = await freshContext.newPage()
      await seedWebSession(fresh, auth, pilgrimageId)
      await openRoom(fresh, isolated.roomId)
      await expect(fresh.getByTestId('e2ee-recovery-banner')).toBeVisible({ timeout: 15_000 })
      await fresh.getByTestId('e2ee-recover-open').click()
      await openCodeInput(fresh)
      await fresh.getByTestId('e2ee-code-input').fill(emergencyCode)
      await fresh.getByTestId('e2ee-recover').click()
      await expect(fresh.getByTestId('e2ee-dialog')).toHaveCount(0, { timeout: 20_000 })
      await expect(fresh.getByTestId(`chat-msg-${stored.id}`)).toContainText(secret, { timeout: 20_000 })
    } finally {
      await freshContext.close()
    }
  })

  test('5. weryfikacja bezpieczeństwa (oracle): szyfrogram w API, 403 bez świeżego OTP i dla cudzego konta', async ({
    page,
    request,
  }) => {
    const userAuth = requireDemo(await demoLogin(request, 'user'), 'demo-login user')
    const adminAuth = requireDemo(await demoLogin(request, 'admin'), 'demo-login admin')
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    const isolated = requireDemo(
      await createIsolatedRoom(request, userAuth, pilgrimageId),
      'izolowany pokój E2EE',
    )
    cleanupRoom = isolated.cleanup
    const secret = `E2EE-ORACLE-${Date.now().toString(36)}`

    await page.setViewportSize({ width: 390, height: 844 })
    await seedWebSession(page, userAuth, pilgrimageId)
    await openRoom(page, isolated.roomId)
    await ackE2eeDialog(page, 20_000)
    await expect(page.getByTestId('chat-e2ee-note')).toContainText('Szyfrowane end-to-end', {
      timeout: 15_000,
    })
    const stored = await sendEncryptedMessage(page, secret)

    // 1. Rekord w API zawiera wyłącznie szyfrogram.
    const msgRes = await request.get('/api/collections/chat_messages/records', {
      headers: { Authorization: userAuth.token },
      params: { filter: `id = "${stored.id}"` },
    })
    expect(msgRes.ok()).toBe(true)
    const msgText = await msgRes.text()
    expect(msgText).not.toContain(secret)
    expect(stored.body).toBe('')
    expect(stored.ciphertext.length).toBeGreaterThan(20)

    // 2. unseal bez świeżego OTP musi zwrócić 403.
    const unsealRes = await request.post('/api/ordynariat/chat/e2ee/auto-recovery/unseal', {
      headers: { Authorization: userAuth.token },
      data: {},
    })
    expect(unsealRes.status()).toBe(403)

    // 3. Zatwierdzenie parowania QR przez innego użytkownika musi zostać odrzucone (403/404).
    const dummyEphPub = 'B'.repeat(88)
    const createRes = await request.post('/api/ordynariat/chat/e2ee/pairings', {
      headers: { Authorization: userAuth.token },
      data: { ephemeralPub: dummyEphPub },
    })
    expect(createRes.status()).toBe(201)
    const pairing = (await createRes.json()) as { id: string; verifyCode: string }
    const foreignApproveRes = await request.post(`/api/ordynariat/chat/e2ee/pairings/${pairing.id}/approve`, {
      headers: { Authorization: adminAuth.token },
      data: { verifyCode: pairing.verifyCode, wrappedPayload: 'AAAA' },
    })
    expect([403, 404]).toContain(foreignApproveRes.status())
  })
})

import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, findPilgrimageId } from './helpers/auth'
import { ackE2eeDialog, assignStaffToPilgrimage } from './helpers/e2ee'

interface AuthResult {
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

const tryDemoLogin = async (
  request: APIRequestContext,
  kind: 'user' | 'admin',
): Promise<AuthResult | null> => {
  const res = await request.post('/api/ordynariat/demo-login', {
    data: { email: ['demo', `${kind}.pl`].join('@'), code: '12345' },
  })
  if (!res.ok()) return null
  return (await res.json()) as AuthResult
}

const resolveAdminAuth = async (request: APIRequestContext): Promise<AuthResult | null> => {
  const demo = await tryDemoLogin(request, 'admin')
  if (demo) return demo
  const email = process.env.E2E_ADMIN_EMAIL ?? ''
  if (!email) return null
  const session = await apiLogin(request, email)
  const recRes = await request.get(`/api/collections/users/records/${encodeURIComponent(session.user.id)}`, {
    headers: { Authorization: session.token },
  })
  const rec = recRes.ok()
    ? ((await recRes.json()) as AuthResult['record'])
    : { id: session.user.id, email: session.user.email, role: session.user.role, is_superadmin: true }
  return { token: session.token, record: rec }
}

const resolvePilgrimAuth = async (request: APIRequestContext): Promise<AuthResult | null> => {
  const demo = await tryDemoLogin(request, 'user')
  if (demo) return demo
  if (!process.env.E2E_ADMIN_EMAIL) return null
  // Demo-login może być wyłączony w CI, ale seed tworzy konto demo pielgrzyma
  // z participantem w grupie — logujemy je przez zwykłe OTP.
  const seededPilgrim = ['demo', 'user.pl'].join('@')
  const email = process.env.E2E_PILGRIM_EMAIL ?? seededPilgrim
  const session = await apiLogin(request, email)
  return {
    token: session.token,
    record: {
      id: session.user.id,
      email: session.user.email,
      role: session.user.role,
      name: 'Pielgrzym E2E',
    },
  }
}

const seedWebSession = async (page: Page, auth: AuthResult, pilgrimageId: string): Promise<void> => {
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
        name: auth.record.name || 'Pielgrzym E2E',
        isSuperadmin: Boolean(auth.record.is_superadmin),
        assignedPilgrimage: auth.record.assigned_pilgrimage || '',
        guardianGroup: auth.record.guardian_group || '',
        demoAllPilgrimages: Boolean(auth.record.demo_all_pilgrimages),
      }),
      pilgrimageId,
    ] as const,
  )
}

const seedAdminSession = async (
  page: Page,
  auth: AuthResult,
  pilgrimageId: string,
  pilgrimageName = 'Pielgrzymka Demonstracyjna 2026',
): Promise<void> => {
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
        name: auth.record.name || 'Organizator E2E',
        isSuperadmin: Boolean(auth.record.is_superadmin),
        assignedPilgrimage: auth.record.assigned_pilgrimage || '',
        guardianGroup: auth.record.guardian_group || '',
      }),
      JSON.stringify({ id: pilgrimageId, name: pilgrimageName, selectedAt: new Date().toISOString() }),
    ] as const,
  )
}

const attachErrorListeners = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  return errors
}

test.describe('Obecność QR ".", foldery/kolory czatu, przypięcia i UX tabel admina', () => {
  test('obecność na czacie: picker godziny z Zatwierdź/Anuluj, brak 400, kamera i skan kropki "."', async ({
    browser,
    request,
  }) => {
    test.slow()
    const adminAuth = await resolveAdminAuth(request)
    const userAuth = await resolvePilgrimAuth(request)
    test.skip(!adminAuth || !userAuth, 'Brak kont testowych demo/E2E_ADMIN_EMAIL')
    if (!adminAuth || !userAuth) return

    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await assignStaffToPilgrimage(request, adminAuth, pilgrimageId)
    const roomsRes = await request.get(
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimageId}"`)}`,
      { headers: { Authorization: userAuth.token } },
    )
    expect(roomsRes.ok()).toBe(true)
    const roomsJson = (await roomsRes.json()) as {
      items: Array<{ id: string; name: string; room_type?: string }>
    }
    const targetRoom =
      roomsJson.items.find((room) => room.room_type === 'group' && room.name.includes('Krzysztofa')) ??
      roomsJson.items.find((room) => room.room_type === 'group')
    expect(targetRoom, 'Seed musi udostępnić pielgrzymowi pokój grupowy').toBeTruthy()

    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const adminPage = await adminCtx.newPage()
    const adminErrors = attachErrorListeners(adminPage)
    await seedAdminSession(adminPage, adminAuth, pilgrimageId)

    await adminPage.goto(`/admin/komunikacja/${targetRoom!.id}`)
    await ackE2eeDialog(adminPage)
    await expect(adminPage.getByTestId('chat-composer-input')).toBeVisible({ timeout: 15_000 })

    await adminPage.getByTestId('chat-composer-add').click()
    // Termin to „teraz + 30 min” zaokrąglone w górę do 5 min (ChatAttendanceDialog) — po 23:25 wypada już jutro; odczyt przed i po otwarciu obejmuje granicę zaokrąglenia.
    const readDeadlineDate = () =>
      adminPage.evaluate(() => {
        const d = new Date(Date.now() + 30 * 60_000)
        d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0)
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      })
    const deadlineBeforeOpen = await readDeadlineDate()
    await adminPage.getByTestId('chat-attendance-open').click()

    const titleInput = adminPage.getByTestId('attendance-title-input')
    await expect(titleInput).toBeVisible({ timeout: 5_000 })
    const uniqueTitle = `Zbiórka autokar E2E ${Date.now().toString(36)}`
    await titleInput.fill(uniqueTitle)

    const deadlineAfterOpen = await readDeadlineDate()
    await expect(adminPage.getByTestId('attendance-date-input')).toHaveValue(
      new RegExp(`^(${deadlineBeforeOpen}|${deadlineAfterOpen})$`),
    )

    // Picker godziny w popupie z widocznymi przyciskami Anuluj i Zatwierdź
    await adminPage.getByTestId('attendance-time-btn').click()
    await expect(adminPage.getByTestId('attendance-time-dialog')).toBeVisible()
    await expect(adminPage.getByTestId('attendance-time-cancel')).toBeVisible()
    await expect(adminPage.getByTestId('attendance-time-confirm')).toBeVisible()
    await adminPage.getByTestId('attendance-time-cancel').click()
    await expect(adminPage.getByTestId('attendance-time-dialog')).toBeHidden()

    await adminPage.getByTestId('attendance-time-btn').click()
    await adminPage.getByTestId('attendance-time-confirm').click()
    await expect(adminPage.getByTestId('attendance-time-dialog')).toBeHidden()

    const selectAllBtn = adminPage.getByTestId('attendance-select-all')
    if ((await selectAllBtn.innerText()).includes('Zaznacz')) {
      await selectAllBtn.click()
    }
    // Weryfikuj przełączanie Odznacz -> Zaznacz wszystkich
    await selectAllBtn.click()
    await expect(selectAllBtn).toContainText('Zaznacz')
    await selectAllBtn.click()
    await expect(selectAllBtn).toContainText('Odznacz')
    const [createAttRes] = await Promise.all([
      adminPage.waitForResponse(
        (res) =>
          res.url().includes('/api/ordynariat/chat/attendance') &&
          !res.url().includes('/confirm') &&
          res.request().method() === 'POST',
      ),
      adminPage.getByTestId('attendance-create-submit').click(),
    ])
    const createAttStatus = createAttRes.status()
    const createAttBody = createAttStatus === 200 ? '' : await createAttRes.text()
    expect(createAttStatus, `POST /api/ordynariat/chat/attendance bez błędu 400: ${createAttBody}`).toBe(200)

    const adminCard = adminPage.getByTestId('chat-attendance-card').filter({ hasText: uniqueTitle }).last()
    await expect(adminCard).toBeVisible({ timeout: 10_000 })
    await adminCard.getByTestId('attendance-qr-btn').click()
    await expect(adminPage.getByTestId('attendance-qr-value')).toHaveText('.')
    await adminPage.keyboard.press('Escape')

    // Strona pielgrzyma: podpięcie szpiega getUserMedia + mock BarcodeDetector zwracający "."
    const userCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const userPage = await userCtx.newPage()
    const userErrors = attachErrorListeners(userPage)
    await userPage.addInitScript(() => {
      const win = window as unknown as {
        __getUserMediaCalls?: number
        BarcodeDetector?: unknown
      }
      win.__getUserMediaCalls = 0
      const fakeDevices = {
        getUserMedia: async () => {
          win.__getUserMediaCalls = (win.__getUserMediaCalls || 0) + 1
          const canvas = document.createElement('canvas')
          canvas.width = 64
          canvas.height = 64
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, 64, 64)
          }
          return canvas.captureStream(15)
        },
      }
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: fakeDevices,
      })
      Object.defineProperty(window, 'BarcodeDetector', {
        configurable: true,
        writable: true,
        value: class FakeBarcodeDetector {
          async detect() {
            return [{ rawValue: '.' }]
          }
        },
      })
    })
    await seedWebSession(userPage, userAuth, pilgrimageId)
    await userPage.goto(`/chat/${targetRoom!.id}`)
    await ackE2eeDialog(userPage)

    const userCard = userPage.getByTestId('chat-attendance-card').filter({ hasText: uniqueTitle }).last()
    await expect(userCard).toBeVisible({ timeout: 15_000 })
    await expect(userCard.getByTestId('attendance-my-status')).toContainText(/Nie odhaczono|Oczekuje/i)

    const [confirmRes] = await Promise.all([
      userPage.waitForResponse(
        (res) =>
          res.url().includes('/api/ordynariat/chat/attendance/') &&
          res.url().endsWith('/confirm') &&
          res.request().method() === 'POST',
      ),
      userCard.getByTestId('attendance-confirm-btn').click(),
    ])
    expect(confirmRes.status(), 'Potwierdzenie obecności kropką "."').toBe(200)

    const camCalls = await userPage.evaluate(
      () => (window as unknown as { __getUserMediaCalls?: number }).__getUserMediaCalls ?? 0,
    )
    expect(camCalls, 'Kliknięcie Zaznacz obecność pyta o kamerę').toBeGreaterThanOrEqual(1)
    await expect(userCard.getByTestId('attendance-my-status')).toContainText(/Obecny|autobusie/i, {
      timeout: 10_000,
    })

    expect(adminErrors).toEqual([])
    expect(userErrors).toEqual([])
    await adminCtx.close()
    await userCtx.close()
  })

  test('czaty: foldery i kolory per użytkownik oraz zarządzanie przypiętymi wiadomościami (edycja/usuwanie)', async ({
    browser,
    request,
  }) => {
    test.slow()
    const adminAuth = await resolveAdminAuth(request)
    const userAuth = await resolvePilgrimAuth(request)
    test.skip(!adminAuth || !userAuth, 'Brak kont testowych demo/E2E_ADMIN_EMAIL')
    if (!adminAuth || !userAuth) return

    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await assignStaffToPilgrimage(request, adminAuth, pilgrimageId)

    // 1. Pielgrzym: folder + kolor na liście czatów
    const userCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const userPage = await userCtx.newPage()
    const userErrors = attachErrorListeners(userPage)
    await seedWebSession(userPage, userAuth, pilgrimageId)
    await userPage.goto('/chat')

    const organizeBtn = userPage.locator('[data-testid^="chat-organize-room-"]').first()
    await expect(organizeBtn).toBeVisible({ timeout: 15_000 })
    const roomTestId = await organizeBtn.getAttribute('data-testid')
    const organizedRoomId = (roomTestId ?? '').replace('chat-organize-room-', '')
    expect(organizedRoomId.length).toBeGreaterThan(0)

    const folderName = `Grupa E2E ${Date.now().toString(36)}`
    await organizeBtn.click()
    await expect(userPage.getByTestId('chat-room-prefs-dialog')).toBeVisible()
    await userPage.getByTestId('room-prefs-folder-input').fill(folderName)
    await userPage.getByTestId('room-prefs-color-green').click()

    const [savePrefsRes] = await Promise.all([
      userPage.waitForResponse(
        (res) =>
          res.url().includes('/api/collections/chat_room_prefs/records') &&
          (res.request().method() === 'POST' || res.request().method() === 'PATCH'),
      ),
      userPage.getByTestId('room-prefs-save').click(),
    ])
    expect(savePrefsRes.status()).toBe(200)

    const folderChip = userPage.getByTestId(`chat-folder-chip-${folderName}`)
    await expect(folderChip).toBeVisible({ timeout: 10_000 })
    await folderChip.click()
    await expect(userPage.getByTestId(`chat-room-${organizedRoomId}`)).toBeVisible()

    // Trwałość po przeładowaniu
    await userPage.reload()
    await expect(userPage.getByTestId(`chat-folder-chip-${folderName}`)).toBeVisible({ timeout: 15_000 })

    // Sprzątanie folderu i koloru
    await userPage.getByTestId(`chat-organize-room-${organizedRoomId}`).click()
    await userPage.getByTestId('room-prefs-folder-input').fill('')
    await userPage.getByTestId('room-prefs-color-none').click()
    await userPage.getByTestId('room-prefs-save').click()
    await expect(userPage.getByTestId(`chat-folder-chip-${folderName}`)).toHaveCount(0)

    expect(userErrors).toEqual([])
    await userCtx.close()

    // 2. Admin: tworzenie przypięcia, otwarcie "Zarządzaj przypiętymi", edycja (PATCH 200) i usunięcie
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const adminPage = await adminCtx.newPage()
    const adminErrors = attachErrorListeners(adminPage)
    await seedAdminSession(adminPage, adminAuth, pilgrimageId)
    await adminPage.goto(`/admin/komunikacja`)
    await adminPage.getByText('Grupa Matki Bożej').first().click()
    await ackE2eeDialog(adminPage)
    await expect(adminPage.getByTestId('chat-composer-input')).toBeVisible({ timeout: 15_000 })

    const pinBody = `Ogłoszenie E2E do edycji ${Date.now().toString(36)}`
    await adminPage.getByTestId('chat-room-actions-btn').click()
    await adminPage.getByTestId('chat-room-manage-pins').click()
    const manageDialog = adminPage.getByTestId('chat-pins-manage-dialog')
    await expect(manageDialog).toBeVisible()

    await adminPage.getByTestId('pins-manage-add').click()
    await adminPage.getByTestId('chat-pin-body-input').fill(pinBody)
    const [createPinRes] = await Promise.all([
      adminPage.waitForResponse(
        (res) =>
          res.url().includes('/api/collections/chat_pins/records') && res.request().method() === 'POST',
      ),
      adminPage.getByTestId('chat-pin-submit').click(),
    ])
    expect(createPinRes.status()).toBe(200)

    // Dodanie przypięcia zamyka menedżer — otwórz go ponownie z banera.
    await adminPage.getByTestId('chat-pins-manage-btn').click()
    await expect(manageDialog).toBeVisible({ timeout: 10_000 })

    const targetCard = manageDialog.locator('[data-testid^="manage-pin-card-"]', { hasText: pinBody }).first()
    await expect(targetCard).toBeVisible({ timeout: 10_000 })

    // Edycja przypięcia
    await targetCard.locator('[data-testid^="pin-edit-"]').click()
    const editedBody = `${pinBody} [ZAKTUALIZOWANE]`
    await adminPage.getByTestId('chat-pin-body-input').fill(editedBody)
    const [patchPinRes] = await Promise.all([
      adminPage.waitForResponse(
        (res) =>
          res.url().includes('/api/collections/chat_pins/records/') && res.request().method() === 'PATCH',
      ),
      adminPage.getByTestId('chat-pin-submit').click(),
    ])
    expect(patchPinRes.status()).toBe(200)

    // Edycja również zamyka menedżer — wróć do niego przed weryfikacją i usunięciem.
    await adminPage.getByTestId('chat-pins-manage-btn').click()
    await expect(manageDialog).toBeVisible({ timeout: 10_000 })

    const updatedCard = manageDialog
      .locator('[data-testid^="manage-pin-card-"]', { hasText: editedBody })
      .first()
    await expect(updatedCard).toBeVisible({ timeout: 10_000 })

    // Usunięcie przypięcia z potwierdzeniem
    await updatedCard.locator('[data-testid^="pin-delete-"]').click()
    await expect(adminPage.getByTestId('pin-delete-confirm-dialog')).toBeVisible()
    const [delPinRes] = await Promise.all([
      adminPage.waitForResponse(
        (res) =>
          res.url().includes('/api/collections/chat_pins/records/') && res.request().method() === 'DELETE',
      ),
      adminPage.getByTestId('pin-delete-confirm-btn').click(),
    ])
    expect([200, 204]).toContain(delPinRes.status())
    await expect(
      manageDialog.locator('[data-testid^="manage-pin-card-"]', { hasText: editedBody }),
    ).toHaveCount(0)

    expect(adminErrors).toEqual([])
    await adminCtx.close()
  })

  test('panel admina: równe nagłówki tabel, wyśrodkowane przyciski, kolejność akcji i sortowanie mobilne', async ({
    browser,
    request,
  }) => {
    // Dwa własne konteksty (desktop 1280 + mobile 390) i pełny audyt tabel —
    // 30 s budżetu wystarcza tylko na chromium; na pixel-7 test się nie mieścił.
    test.slow()
    const adminAuth = await resolveAdminAuth(request)
    test.skip(!adminAuth, 'Brak konta admina demo/E2E_ADMIN_EMAIL')
    if (!adminAuth) return

    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await assignStaffToPilgrimage(request, adminAuth, pilgrimageId)

    // Desktop 1280x800: wyrównanie nagłówków th w Uczestnikach i Grupach + układ paska akcji
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const desktopPage = await desktopCtx.newPage()
    const desktopErrors = attachErrorListeners(desktopPage)
    await seedAdminSession(desktopPage, adminAuth, pilgrimageId)

    for (const url of [`/admin/pielgrzymki/${pilgrimageId}/uczestnicy`, '/admin/grupy']) {
      await desktopPage.goto(url)
      await expect(desktopPage.locator('.q-table thead th').first()).toBeVisible({ timeout: 15_000 })
      const metrics = await desktopPage.evaluate(() => {
        const ths = [...document.querySelectorAll('.q-table thead th')]
          .map((el) => {
            const r = el.getBoundingClientRect()
            return {
              top: r.top,
              height: r.height,
              centerY: r.top + r.height / 2,
              text: el.textContent?.trim() ?? '',
            }
          })
          .filter((b) => b.height > 0)
        const tops = ths.map((t) => t.top)
        const heights = ths.map((t) => t.height)
        const barButtons = [...document.querySelectorAll('.utd-admin-bar .q-btn')].map((b) => ({
          text: b.textContent?.trim() ?? '',
          x: b.getBoundingClientRect().x,
          inIo: Boolean(b.closest('.utd-admin-bar__io')),
        }))
        return {
          thCount: ths.length,
          topSpread: Math.max(...tops) - Math.min(...tops),
          heightSpread: Math.max(...heights) - Math.min(...heights),
          barButtons,
        }
      })
      expect(metrics.thCount).toBeGreaterThanOrEqual(3)
      expect(metrics.topSpread, `${url}: th top spread`).toBeLessThanOrEqual(2)
      expect(metrics.heightSpread, `${url}: th height spread`).toBeLessThanOrEqual(2)
      if (metrics.barButtons.length >= 2) {
        const addBtn = metrics.barButtons.find((b) => b.text.includes('Dodaj'))
        const ioBtns = metrics.barButtons.filter((b) => b.inIo)
        if (addBtn && ioBtns.length > 0) {
          for (const io of ioBtns) {
            expect(addBtn.x, `${url}: Dodaj po lewej od ${io.text}`).toBeLessThan(io.x)
          }
        }
      }
    }
    expect(desktopErrors).toEqual([])
    await desktopCtx.close()

    // Mobile 390x844: brak obciętego tekstu w przyciskach akcji, Dodaj po lewej, I/O po prawej, dropdown sortowania
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const mobilePage = await mobileCtx.newPage()
    const mobileErrors = attachErrorListeners(mobilePage)
    await seedAdminSession(mobilePage, adminAuth, pilgrimageId)
    await mobilePage.goto(`/admin/pielgrzymki/${pilgrimageId}/uczestnicy`)

    const mobileSort = mobilePage.getByTestId('admin-shell').getByTestId('admin-mobile-sort')
    await expect(mobileSort).toBeVisible({ timeout: 15_000 })

    const mobileLayout = await mobilePage.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth
      const btns = [...document.querySelectorAll('.utd-admin-bar .q-btn')].map((el) => {
        const r = el.getBoundingClientRect()
        return {
          text: el.textContent?.trim() ?? '',
          x: r.x,
          height: r.height,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          inIo: Boolean(el.closest('.utd-admin-bar__io')),
        }
      })
      return { overflow, btns }
    })
    expect(mobileLayout.overflow).toBeLessThanOrEqual(1)
    expect(mobileLayout.btns.length).toBeGreaterThanOrEqual(2)
    for (const b of mobileLayout.btns) {
      expect(b.height, `przycisk "${b.text}" min 44px`).toBeGreaterThanOrEqual(44)
      expect(b.scrollHeight, `przycisk "${b.text}" bez przycięcia`).toBeLessThanOrEqual(b.clientHeight + 3)
    }

    // Zmiana sortowania w dropdownie mobilnym aktualizuje stan i nie powoduje błędów
    await mobileSort.click()
    await mobilePage.getByRole('option', { name: 'Nazwisko (malejąco)' }).click()
    await expect(mobileSort).toHaveValue('Nazwisko (malejąco)')
    await expect(mobilePage.locator('.q-table__grid-content')).toBeVisible()

    expect(mobileErrors).toEqual([])
    await mobileCtx.close()
  })
  test('obecność QR bez kamery (#364): token wprost do skanera — ważny, zły, z innego sprawdzenia, powtórny, po terminie', async ({
    browser,
    request,
    browserName,
  }) => {
    // Atrapa kamery opiera się na `canvas.captureStream` (Chromium); CI uruchamia ten plik w Chromium.
    test.skip(browserName !== 'chromium', 'atrapa kamery tylko w Chromium')
    test.slow()
    const adminAuth = await resolveAdminAuth(request)
    const userAuth = await resolvePilgrimAuth(request)
    test.skip(!adminAuth || !userAuth, 'Brak kont testowych demo/E2E_ADMIN_EMAIL')
    if (!adminAuth || !userAuth) return
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await assignStaffToPilgrimage(request, adminAuth, pilgrimageId)
    const rooms = (await (
      await request.get(
        `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimageId}" && group = ""`)}`,
        { headers: { Authorization: userAuth.token } },
      )
    ).json()) as { items: Array<{ id: string }> }
    const roomId = rooms.items[0]!.id
    const admin = { Authorization: adminAuth.token }
    const pilgrim = { Authorization: userAuth.token }
    const createCheck = async (title: string, deadlineMs: number) => {
      const res = await request.post('/api/ordynariat/chat/attendance', {
        headers: admin,
        data: {
          room: roomId,
          title,
          deadline: new Date(Date.now() + deadlineMs).toISOString(),
          userIds: [userAuth.record.id],
        },
      })
      expect(res.status(), await res.text()).toBe(200)
      return (await res.json()) as { id: string; qrToken: string }
    }
    const confirmApi = (checkId: string, code: string) =>
      request.post(`/api/ordynariat/chat/attendance/${checkId}/confirm`, { headers: pilgrim, data: { code } })

    const uniqueTitle = `QR ${Date.now().toString(36)}`
    const check = await createCheck(uniqueTitle, 60 * 60_000)
    const other = await createCheck(`${uniqueTitle} B`, 60 * 60_000)
    expect(check.qrToken).toMatch(/^.{24}$/)

    // Skaner dostaje wartość z `window.__qrValue` — ta sama ścieżka co po zdekodowaniu klatki kamery.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const page = await ctx.newPage()
      await page.addInitScript(() => {
        const win = window as unknown as { __qrValue?: string }
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia: async () => {
              const canvas = document.createElement('canvas')
              canvas.width = 64
              canvas.height = 64
              // Bez narysowanej klatki strumień nie ma wymiarów i skaner nigdy nie startuje.
              const ctx = canvas.getContext('2d')
              if (ctx) {
                ctx.fillStyle = '#ffffff'
                ctx.fillRect(0, 0, 64, 64)
              }
              return canvas.captureStream(15)
            },
          },
        })
        Object.defineProperty(window, 'BarcodeDetector', {
          configurable: true,
          writable: true,
          value: class FakeBarcodeDetector {
            async detect() {
              return win.__qrValue ? [{ rawValue: win.__qrValue }] : []
            }
          },
        })
      })
      await seedWebSession(page, userAuth, pilgrimageId)
      await page.goto(`/chat/${roomId}`)
      await ackE2eeDialog(page)
      const card = page.getByTestId('chat-attendance-card').filter({ hasText: uniqueTitle }).first()
      await expect(card).toBeVisible({ timeout: 15_000 })

      const scan = async (value: string) => {
        await page.evaluate((v) => {
          ;(window as unknown as { __qrValue?: string }).__qrValue = v
        }, value)
        const [res] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith(`/attendance/${check.id}/confirm`) && r.request().method() === 'POST',
          ),
          card.getByTestId('attendance-confirm-btn').click(),
        ])
        return res
      }

      // Zły kod i kod z innego sprawdzenia: 400 invalid_qr, obecność nie zapisana.
      expect((await scan('zly-kod-zly-kod-zly-kod-')).status()).toBe(400)
      expect((await scan(other.qrToken)).status()).toBe(400)
      await expect(card.getByTestId('attendance-my-status')).not.toContainText(/Obecny/i)

      // Ważny token: 200, status „Obecny”.
      expect((await scan(check.qrToken)).status()).toBe(200)
      await expect(card.getByTestId('attendance-my-status')).toContainText(/Obecny|autobusie/i, {
        timeout: 10_000,
      })
    } finally {
      await ctx.close()
    }

    // Powtórny skan: idempotentny (200), wpis zostaje „present”.
    const again = await confirmApi(check.id, check.qrToken)
    expect(again.status()).toBe(200)
    expect(((await again.json()) as { status: string }).status).toBe('present')

    // Po terminie: termin za 2 s. Serwer sprawdza termin przed kodem, więc zły kod nie zmienia
    // stanu i daje 400 przed terminem, a 409 po nim — czekamy na ten warunek, nie na zegar.
    // (Superusera nie używamy: Caddy w CI zwraca 404 dla /_superusers.)
    const late = await createCheck(`${uniqueTitle} C`, 2_000)
    await expect
      .poll(async () => (await confirmApi(late.id, 'zly-kod-zly-kod-zly-kod-')).status(), {
        timeout: 15_000,
        intervals: [500],
      })
      .toBe(409)
    const lateScan = await confirmApi(late.id, late.qrToken)
    expect(lateScan.status()).toBe(409)
    expect(((await lateScan.json()) as { code: string }).code).toBe('deadline_passed')
  })
})

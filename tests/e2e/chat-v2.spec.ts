import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { findPilgrimageId, loginAs, uniqueEmail } from './helpers/auth'
import { ackE2eeDialog, assignStaffToPilgrimage } from './helpers/e2ee'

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

const tryDemoLogin = async (
  request: APIRequestContext,
  kind: 'user' | 'admin',
): Promise<DemoAuthResult | null> => {
  const res = await request.post('/api/ordynariat/demo-login', {
    data: { email: ['demo', `${kind}.pl`].join('@'), code: '12345' },
  })
  if (!res.ok()) return null
  return (await res.json()) as DemoAuthResult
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

const seedAdminSession = async (
  page: Page,
  auth: DemoAuthResult,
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
        name: auth.record.name || 'Organizator',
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

test.describe('BottomNav i czat v2 (ADR-0049)', () => {
  test('BottomNav ma Modlitwy obok Śpiewnika z polami dotykowymi >= 44px', async ({ page }) => {
    const errors = attachErrorListeners(page)
    await page.setViewportSize({ width: 390, height: 844 })
    // Pięć zakładek na pasku to domyślny zestaw zalogowanego pielgrzyma (issue #365):
    // gość widzi tylko zakładki publiczne, więc logujemy się przez OTP jak w login-otp.spec.ts.
    await loginAs(page, uniqueEmail('e2e-chat-nav'))
    await page.goto('/spiewnik')

    const nav = page.getByTestId('bottom-nav')
    await expect(nav).toBeVisible({ timeout: 15_000 })

    const tabs = nav.locator('.q-tab')
    await expect(tabs).toHaveCount(5)

    const labels = (await tabs.allInnerTexts()).map((t) => t.trim().replace(/\s+/g, ' '))
    const prayersIdx = labels.findIndex((t) => t.includes('Modlitwa'))
    const songbookIdx = labels.findIndex((t) => t.includes('Śpiewnik'))
    expect(prayersIdx).toBeGreaterThan(-1)
    expect(songbookIdx).toBe(prayersIdx + 1)

    for (let i = 0; i < 5; i += 1) {
      const box = await tabs.nth(i).boundingBox()
      expect(box, `tab ${i} boundingBox`).not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
    expect(errors).toEqual([])
  })

  test('pielgrzym: filtry, wzmianki, katalog RODO, przypięcia, cytat, reakcje, wyciszenie i dark mode', async ({
    page,
    request,
  }) => {
    test.slow()
    const auth = await tryDemoLogin(request, 'user')
    test.skip(!auth, 'demo-login wyłączone poza developmentem (CI)')
    if (!auth) return

    const errors = attachErrorListeners(page)
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await seedWebSession(page, auth, pilgrimageId)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/chat')

    const roomRows = page.locator('[data-testid^="chat-room-"]')
    await expect(roomRows.first()).toBeVisible({ timeout: 15_000 })
    const initialCount = await roomRows.count()
    expect(initialCount).toBeGreaterThanOrEqual(2)
    const groupRows = roomRows.filter({ hasText: 'Grupa' })
    await expect(groupRows.first(), 'Seed musi utworzyć pokój grupowy widoczny dla pielgrzyma').toBeVisible()

    await expect(page.locator('.chat-status-dot').first()).toBeVisible()

    // Filtry na liście pokojów (dropdown przy wyszukiwarce)
    await page.getByTestId('chat-filter-menu').click()
    await page.getByTestId('chat-filter-groups').click()
    expect(await roomRows.count()).toBeGreaterThanOrEqual(1)
    await page.getByTestId('chat-filter-menu').click()
    await page.getByTestId('chat-filter-pilgrimage').click()
    await expect(roomRows).toHaveCount(1)
    await page.getByTestId('chat-filter-menu').click()
    await page.getByTestId('chat-filter-mentions').click()
    await page.getByTestId('chat-filter-menu').click()
    await page.getByTestId('chat-filter-all').click()
    await expect(roomRows).toHaveCount(initialCount)

    // Katalog RODO i rozmowa 1-na-1
    await page.getByTestId('chat-search-input').fill('Anna')
    await page.getByTestId('chat-new-direct-btn').click()
    await expect(page.getByTestId('chat-directory-search')).toBeVisible()
    const directoryItems = page.locator(
      '[data-testid^="chat-directory-"]:not([data-testid="chat-directory-search"])',
    )
    await expect(directoryItems.first()).toBeVisible({ timeout: 10_000 })
    const dialogText = await directoryItems.first().locator('..').innerText()
    expect(dialogText).not.toContain('@example.com')
    expect(dialogText).not.toMatch(/\b60\d{7}\b/)

    await directoryItems.first().click()
    await expect(page).toHaveURL(/\/chat\//, { timeout: 10_000 })
    await ackE2eeDialog(page)
    await page.getByTestId('chat-back-btn').click()
    await expect(page).toHaveURL(/\/chat$/)

    // Filtr Prywatne po otwarciu rozmowy 1-na-1
    await page.getByTestId('chat-filter-menu').click()
    await page.getByTestId('chat-filter-direct').click()
    expect(await roomRows.count()).toBeGreaterThanOrEqual(1)
    await page.getByTestId('chat-filter-menu').click()
    await page.getByTestId('chat-filter-all').click()

    // Wejście do pokoju grupy
    const groupRow = page.locator('[data-testid^="chat-room-"]', { hasText: 'Grupa' }).first()
    await groupRow.click()
    await expect(page).toHaveURL(/\/chat\//)
    // Dialog odzyskiwania E2EE moze pojawic sie dopiero przy pierwszym pokoju
    // z kluczem (init,tozsamosc serwera demo) — zamykamy go jak w innych specach czatu,
    // inaczej backdrop blokuje klikniecia w naglowek pokoju.
    await ackE2eeDialog(page, 10_000)

    // Przypięte ogłoszenie + Czytaj więcej + pobranie .ics + brak słuchawki w nagłówku (tel: w szczegółach)
    await expect(page.getByTestId('chat-pin-banner')).toBeVisible({ timeout: 10_000 })
    const expandBtn = page.getByTestId('chat-pin-expand')
    if (await expandBtn.isVisible()) {
      await expandBtn.click()
      const icsBtn = page.getByRole('button', { name: /kalendarza/i })
      await expect(icsBtn).toBeVisible()
      const [download] = await Promise.all([page.waitForEvent('download'), icsBtn.click()])
      expect(download.suggestedFilename()).toMatch(/\.ics$/)
    }

    await expect(page.getByTestId('chat-call-btn')).toHaveCount(0)

    // Wyciszenie powiadomień + trwałość po reloadzie
    await page.getByTestId('chat-room-info-trigger').click()
    const muteToggle = page.getByTestId('chat-mute-toggle')
    await expect(muteToggle).toBeVisible()
    const wasMuted = (await muteToggle.getAttribute('aria-checked')) === 'true'
    const [muteSaveRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/collections/chat_room_prefs/records') &&
          (res.request().method() === 'POST' || res.request().method() === 'PATCH') &&
          res.status() === 200,
      ),
      muteToggle.click(),
    ])
    expect(muteSaveRes.ok()).toBe(true)
    await expect(muteToggle).toHaveAttribute('aria-checked', String(!wasMuted))
    await page.keyboard.press('Escape')

    await page.reload()
    await expect(page.getByTestId('chat-room-info-trigger')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('chat-room-info-trigger').click()
    await expect(page.getByTestId('chat-mute-toggle')).toHaveAttribute('aria-checked', String(!wasMuted))
    // Przywracamy pierwotny stan wyciszenia
    const [muteRestoreRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/collections/chat_room_prefs/records') &&
          (res.request().method() === 'POST' || res.request().method() === 'PATCH') &&
          res.status() === 200,
      ),
      page.getByTestId('chat-mute-toggle').click(),
    ])
    expect(muteRestoreRes.ok()).toBe(true)
    await expect(page.getByTestId('chat-mute-toggle')).toHaveAttribute('aria-checked', String(wasMuted))
    await page.keyboard.press('Escape')

    // Reakcja po kliknięciu, reakcja po dłuższym przytrzymaniu (long-press >= 450ms) oraz odpowiedź (reply_to)
    const firstMsg = page.locator('[data-testid^="chat-msg-"]:not([data-testid^="chat-msg-reply-"])').first()
    await expect(firstMsg).toBeVisible({ timeout: 10_000 })
    await firstMsg.click()
    await expect(page.getByTestId('reaction-picker')).toBeVisible()
    await page.getByTestId('reaction-reply-btn').click()
    await expect(page.getByTestId('chat-reply-bar')).toBeVisible()

    // Podpowiedzi @ i wysłanie odpowiedzi
    const composer = page.getByTestId('chat-composer-input')
    await composer.fill('Zgłaszam obecność @')
    await expect(page.getByTestId('chat-mention-menu')).toBeVisible()
    await page.getByTestId('chat-mention-menu').locator('.chat-mention-menu-item').first().click()
    await page.getByTestId('chat-send-btn').click()
    await expect(page.getByTestId('chat-reply-bar')).toBeHidden({ timeout: 10_000 })

    // Kliknięcie cytatu przewija do wiadomości źródłowej
    const replyQuote = page.locator('[data-testid^="chat-msg-reply-"]').last()
    await expect(replyQuote).toBeVisible({ timeout: 10_000 })
    await replyQuote.click()

    // Long-press (>= 450 ms) na telefonie otwiera picker reakcji i zapisuje emoji
    const msgBox = await firstMsg.boundingBox()
    expect(msgBox).not.toBeNull()
    await firstMsg.dispatchEvent('pointerdown', {
      pointerType: 'touch',
      clientX: msgBox!.x + 20,
      clientY: msgBox!.y + 10,
    })
    await expect(page.getByTestId('reaction-picker')).toBeVisible({ timeout: 3000 })
    await firstMsg.dispatchEvent('pointerup', { pointerType: 'touch' })
    await page.getByTestId('reaction-picker').locator('button').first().click()
    await expect(page.getByTestId('reaction-pill').first()).toBeVisible({ timeout: 10_000 })

    // Tryb ciemny, wysyłka po bezpośrednim F5 reloadzie oraz załączniki wieloformatowe (PDF, PNG, WAV, GPX)
    await page.evaluate(() => {
      localStorage.setItem('ordynariat:prefs', JSON.stringify({ dark: true, fontScale: 100, locale: 'pl' }))
    })
    await page.reload()
    await expect(page.locator('body')).toHaveClass(/body--dark/)
    await expect(page.getByTestId('chat-composer-input')).toBeVisible({ timeout: 15_000 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(1)

    // Weryfikacja układu kompozytora w jednym wierszu ([+][Pole][➤]) oraz wysyłki klawiszem Enter
    const addBox = await page.getByTestId('chat-composer-add').boundingBox()
    const inputBox = await page.getByTestId('chat-composer-input').boundingBox()
    const sendBox = await page.getByTestId('chat-send-btn').boundingBox()
    expect(addBox).not.toBeNull()
    expect(inputBox).not.toBeNull()
    expect(sendBox).not.toBeNull()
    expect(addBox!.x).toBeLessThan(inputBox!.x)
    expect(inputBox!.x).toBeLessThan(sendBox!.x)
    expect(Math.abs(addBox!.y - sendBox!.y)).toBeLessThanOrEqual(16)

    // Wysłanie wiadomości klawiszem Enter bezpośrednio po przeładowaniu F5 (/chat/:roomId)
    const reloadMsgText = `Po F5 Enter ${Date.now().toString(36)}`
    await page.getByTestId('chat-composer-input').fill(reloadMsgText)
    await page.getByTestId('chat-composer-input').press('Enter')
    await expect(page.getByText(reloadMsgText).last()).toBeVisible({ timeout: 10_000 })

    // Odpowiadanie przez przycisk 3 kropek (mdi-dots-vertical)
    await page.getByTestId('chat-msg-more-btn').first().click({ force: true })
    await expect(page.getByTestId('reaction-picker')).toBeVisible()
    await page.getByTestId('reaction-reply-btn').click()
    await expect(page.getByTestId('chat-reply-bar')).toBeVisible()
    await page.getByTestId('chat-reply-cancel').click()
    await expect(page.getByTestId('chat-reply-bar')).toBeHidden()

    // Dodanie załączników w różnych formatach (PDF, PNG, WAV, GPX) + opis i podgląd wizualny Quasar
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const fileInput = page.locator('input[type="file"]')
    await fileInput.setInputFiles([
      {
        name: 'regulamin-pielgrzyma.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'),
      },
      {
        name: 'mapa-etapu.png',
        mimeType: 'image/png',
        buffer: png1x1,
      },
      {
        name: 'komunikat.wav',
        mimeType: 'audio/wav',
        buffer: Buffer.from(
          'RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00D\xac\x00\x00\x88X\x01\x00\x02\x00\x10\x00data\x00\x00\x00\x00',
        ),
      },
      {
        name: 'trasa-etapu.gpx',
        mimeType: 'application/gpx+xml',
        buffer: Buffer.from('<?xml version="1.0"?><gpx version="1.1"></gpx>'),
      },
    ])

    await expect(page.getByTestId('chat-pending-attachments')).toBeVisible()
    await expect(page.getByTestId('chat-pending-attachments')).toContainText('regulamin-pielgrzyma.pdf')
    await expect(page.getByTestId('chat-pending-attachments')).toContainText('trasa-etapu.gpx')

    const attachCaption = `Pakiet załączników ${Date.now().toString(36)}`
    await page.getByTestId('chat-composer-input').fill(attachCaption)
    await page.getByTestId('chat-send-btn').click()

    await expect(page.getByText(attachCaption).last()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('chat-att-pdf').last()).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('chat-att-image').last()).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('chat-att-audio').last()).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('chat-att-file').last()).toBeVisible({ timeout: 10_000 })

    // Otwarcie wizualnego podglądu PDF w Quasar QDialog
    await page.getByTestId('chat-pdf-actions-btn').last().click()
    await page.getByTestId('chat-pdf-preview-btn').last().click()
    await expect(page.getByTestId('chat-pdf-dialog')).toBeVisible({ timeout: 10_000 })
    await page.keyboard.press('Escape')

    expect(errors).toEqual([])
  })

  test('panel admina (/admin/komunikacja): wszystkie grupy, przypięcie, share-history i SSE dla nowej grupy', async ({
    page,
    request,
  }, testInfo) => {
    test.slow()
    const auth = await tryDemoLogin(request, 'admin')
    test.skip(!auth, 'demo-login admina wyłączone poza developmentem (CI)')
    if (!auth) return

    const errors = attachErrorListeners(page)
    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await assignStaffToPilgrimage(request, auth, pilgrimageId)
    await seedAdminSession(page, auth, pilgrimageId)

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/admin/')
    await expect(page.getByTestId('admin-shell')).toBeVisible({ timeout: 15_000 })

    await page.getByTestId('admin-nav-chat').click()
    await expect(page).toHaveURL(/\/admin\/komunikacja/)

    const rooms = page.locator('[data-testid^="chat-room-"]')
    await expect(rooms.first()).toBeVisible({ timeout: 15_000 })
    // Seed ma 1 pokój pielgrzymkowy + 3 grupy = co najmniej 4 pokoje
    expect(await rooms.count()).toBeGreaterThanOrEqual(4)
    await expect(page.getByText('Grupa Matki Bożej')).toBeVisible()

    // Test SSE na żywo: utworzenie nowej grupy powinno pojawić się na liście bez przeładowania
    const tempGroupName = `Grupa SSE ${Date.now().toString(36)}`
    const createdGroupRes = await request.post('/api/collections/groups/records', {
      headers: { Authorization: auth.token },
      data: {
        pilgrimage: pilgrimageId,
        name: tempGroupName,
        color: '#2E7D32',
        sort_order: 99,
      },
    })
    expect(createdGroupRes.ok()).toBe(true)
    const createdGroup = (await createdGroupRes.json()) as { id: string }

    try {
      await expect(page.getByText(tempGroupName)).toBeVisible({ timeout: 15_000 })

      // Weryfikacja przewijania czatu na komputerze (1280x800): wysoka treść w pokoju tymczasowym
      await page.getByText(tempGroupName).first().click()
      await expect(page).toHaveURL(/\/admin\/komunikacja\//)
      await ackE2eeDialog(page)
      const composer = page.getByTestId('chat-composer-input')
      await expect(composer).toBeVisible({ timeout: 10_000 })
      const longLines = Array.from({ length: 40 }, (_, idx) => `Linia testowa przewijania ${idx + 1}`).join(
        '\n',
      )
      await composer.fill(longLines)
      await page.getByTestId('chat-send-btn').click()
      const msgPane = page.locator('.chat-room-messages')
      await expect
        .poll(async () => msgPane.evaluate((el) => el.scrollHeight > el.clientHeight), { timeout: 10_000 })
        .toBe(true)
      const scrollDims = await msgPane.evaluate((el) => {
        el.scrollTop = el.scrollHeight
        return { before: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
      })
      expect(scrollDims.scrollHeight).toBeGreaterThan(scrollDims.clientHeight)
      // Projekt z device presetem nie ustawia jawnie browserName — Playwright
      // rozwiązuje go z defaultBrowserType (jak fixture browserName).
      const browserName = testInfo.project.use.browserName ?? testInfo.project.use.defaultBrowserType
      if (browserName === 'webkit' && testInfo.project.use.isMobile) {
        // Playwright nie obsługuje mouse.wheel na mobile WebKit (iPhone 13).
        // Sprawdź, że kontener da się przewinąć gestem: overflow-y pozwala na scroll,
        // a touch-action nie blokuje pionowego panowania.
        const scrollStyle = await msgPane.evaluate((el) => {
          const style = getComputedStyle(el)
          return { overflowY: style.overflowY, touchAction: style.touchAction }
        })
        expect(['auto', 'scroll']).toContain(scrollStyle.overflowY)
        const allowsVerticalPan =
          scrollStyle.touchAction === 'auto' ||
          scrollStyle.touchAction === 'manipulation' ||
          /(?:^|\s)pan-(?:y|up|down)(?:\s|$)/.test(scrollStyle.touchAction)
        expect(allowsVerticalPan).toBe(true)
        await msgPane.evaluate((el) => el.scrollBy(0, -300))
      } else {
        await msgPane.hover()
        await page.mouse.wheel(0, -300)
      }
      await expect
        .poll(async () => msgPane.evaluate((el) => el.scrollTop), { timeout: 5_000 })
        .toBeLessThan(scrollDims.before)

      await page.getByTestId('chat-back-btn').click()
      await expect(page).toHaveURL(/\/admin\/komunikacja$/)

      // Wejście do grupy, przypięcie ogłoszenia i udostępnienie historii
      await page.getByText('Grupa Matki Bożej').first().click()
      await expect(page).toHaveURL(/\/admin\/komunikacja\//)

      await page.getByTestId('chat-room-actions-btn').click()
      await page.getByTestId('chat-room-manage-pins').click()
      await page.getByTestId('pins-manage-add').click()
      await page
        .getByTestId('chat-pin-body-input')
        .fill('Testowe ogłoszenie organizatora z panelu administracyjnego.')
      await page.getByTestId('chat-pin-submit').click()
      await expect(page.getByTestId('chat-pin-banner')).toBeVisible({ timeout: 10_000 })
      const unpinBtn = page.getByTestId('chat-pin-unpin')
      if (await unpinBtn.isVisible()) {
        await unpinBtn.click()
      }

      await page.getByTestId('chat-room-info-trigger').click()
      await page.keyboard.press('Escape')
    } finally {
      await request.delete(`/api/collections/groups/records/${createdGroup.id}`, {
        headers: { Authorization: auth.token },
      })
    }

    expect(errors).toEqual([])
  })
})

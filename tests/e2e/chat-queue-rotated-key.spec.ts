import { webcrypto } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { apiLogin, findPilgrimageId, uniqueEmail } from './helpers/auth'
import { ackE2eeDialog } from './helpers/e2ee'
import { createIsolatedRoom, resolveAuth, seedSession } from './helpers/isolatedRoom'

// Service worker pobiera dane poza zasięgiem `page.route`, więc braku zasięgu nie dałoby się udać.
test.use({ serviceWorkers: 'block' })

test('wiadomość z kolejki wychodzi po zmianie klucza pokoju i ponownym uruchomieniu (#800)', async ({
  page,
  request,
}, testInfo) => {
  test.slow()
  const auth = await resolveAuth(request, 'user')
  const admin = await resolveAuth(request, 'admin')
  test.skip(!auth || !admin, 'demo-login wyłączony poza developmentem (brak konta testowego)')
  if (!auth || !admin) return
  const headers = { Authorization: admin.token }
  const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
  const { roomId, cleanup } = await createIsolatedRoom(request, auth, pilgrimageId)
  let participantId = ''
  const leave = async (): Promise<void> => {
    if (!participantId) return
    const res = await request.delete(`/api/collections/participants/records/${participantId}`, { headers })
    expect(res.ok(), 'usunięcie drugiej osoby').toBe(true)
    participantId = ''
  }

  try {
    // Druga osoba w grupie: wystarczy jej klucz publiczny, telefon pielgrzyma sam poda jej klucz pokoju.
    const other = await apiLogin(request, uniqueEmail('e2e-rotacja'))
    const room = (await (
      await request.get(`/api/collections/chat_rooms/records/${roomId}`, { headers })
    ).json()) as { group: string }
    const enrolled = await request.post('/api/collections/participants/records', {
      headers,
      data: {
        user: other.user.id,
        pilgrimage: pilgrimageId,
        group: room.group,
        first_name: 'Osoba',
        last_name: 'Testowa',
        email: other.user.email,
        phone: '600100200',
        consent_processing: true,
        consent_version: '2026-12-14-v2',
        status: 'confirmed',
      },
    })
    expect(enrolled.ok(), await enrolled.text()).toBe(true)
    participantId = ((await enrolled.json()) as { id: string }).id
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])
    const published = await request.post('/api/collections/chat_user_keys/records', {
      headers: { Authorization: other.token },
      data: {
        user: other.user.id,
        public_key: Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64'),
      },
    })
    expect(published.ok(), await published.text()).toBe(true)

    await page.setViewportSize({ width: 390, height: 844 })
    await seedSession(page, auth, pilgrimageId, 'web')
    const ready = page.getByTestId('chat-e2ee-note')
    await page.goto(`/chat/${roomId}`)
    await ackE2eeDialog(page, 15_000)
    await expect(ready).toContainText('Szyfrowane end-to-end', { timeout: 30_000 })
    /** Wersje klucza pokoju, które ma dana osoba. */
    const versions = async (token: string): Promise<number[]> => {
      const res = await request.get('/api/collections/chat_room_keys/records', {
        headers: { Authorization: token },
        params: { filter: `room = "${roomId}"`, sort: 'key_version' },
      })
      return ((await res.json()) as { items: { key_version: number }[] }).items.map((k) => k.key_version)
    }
    await expect.poll(() => versions(other.token), { message: 'druga osoba ma klucz pokoju' }).toEqual([1])

    let online = false
    const sent: { key: string | undefined; version: number; status: number }[] = []
    await page.route('**/api/collections/chat_messages/records*', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      if (!online) return route.abort('connectionreset')
      const response = await route.fetch()
      sent.push({
        key: route.request().headers()['x-idempotency-key'],
        version: (route.request().postDataJSON() as { key_version: number }).key_version,
        status: response.status(),
      })
      return route.fulfill({ response })
    })
    const text = `Zbiórka ${Date.now().toString(36)}`
    await page.getByTestId('chat-composer-input').fill(text)
    await page.getByTestId('chat-send-btn').click()
    await expect(page.getByTestId('chat-msg-state')).toContainText('Czeka na zasięg')

    // Druga osoba odchodzi, aplikacja uruchamia się od nowa i zakłada nowy klucz pokoju.
    await leave()
    await page.reload()
    await expect(ready).toContainText('Szyfrowane end-to-end', { timeout: 30_000 })
    await expect.poll(() => versions(auth.token), { message: 'nowy klucz pokoju' }).toEqual([1, 2])
    const banner = page.getByTestId('offline-queue-banner')
    await expect(banner).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('1-po-restarcie.png'), animations: 'disabled' })

    online = true
    await banner.getByTestId('offline-queue-send').click()
    await expect(page.locator('[data-testid^="chat-msg-"]', { hasText: text })).toHaveCount(1, {
      timeout: 30_000,
    })
    await expect(banner).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('2-wyslana.png'), animations: 'disabled' })

    expect(sent.map(({ version, status }) => [version, status])).toEqual([
      [1, 400],
      [2, 200],
    ])
    expect(new Set(sent.map(({ key }) => key)).size, 'obie próby mają ten sam klucz').toBe(1)
    const rows = await request.get('/api/collections/chat_messages/records', {
      headers,
      params: { filter: `room = "${roomId}" && type = "text"` },
    })
    expect(rows.ok()).toBe(true)
    const saved = (await rows.json()) as { items: unknown[] }
    expect(saved.items, 'na serwerze jest jedna wiadomość').toHaveLength(1)
    expect(JSON.stringify(saved), 'serwer nie widzi tekstu').not.toContain(text)
  } finally {
    try {
      await leave()
    } finally {
      await cleanup()
    }
  }
})

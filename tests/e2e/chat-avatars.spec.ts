import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, findPilgrimageId } from './helpers/auth'
import { ackE2eeDialog } from './helpers/e2ee'

// issue #370: awatar użytkownika z uid — generowany lokalnie, stały, bez zmiany przez użytkownika.
// Konto z seeda (fikcyjna domena example.com), logowanie OTP przez helper apiLogin.

const PILGRIM_EMAIL = 'chat.anna@example.com'

interface WebAuth {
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

const pilgrimAuth = async (request: APIRequestContext): Promise<WebAuth> => {
  const session = await apiLogin(request, PILGRIM_EMAIL)
  const res = await request.get(`/api/collections/users/records/${encodeURIComponent(session.user.id)}`, {
    headers: { Authorization: session.token },
  })
  expect(res.ok(), 'odczyt rekordu użytkownika').toBe(true)
  return { token: session.token, record: (await res.json()) as WebAuth['record'] }
}

const seedWebSession = async (page: Page, auth: WebAuth, pilgrimageId: string): Promise<void> => {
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

test.describe('awatary użytkowników w czacie (issue #370)', () => {
  test('stały awatar z uid, bez zewnętrznych obrazów, działa offline, brak zmiany awatara', async ({
    page,
    request,
    context,
  }) => {
    test.slow()
    const auth = await pilgrimAuth(request)

    const consoleErrors: string[] = []
    const externalImages: string[] = []
    page.on('pageerror', (err) => consoleErrors.push(err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('request', (req) => {
      if (req.resourceType() === 'image' && /gravatar|dicebear|robohash|avatars\./i.test(req.url())) {
        externalImages.push(req.url())
      }
    })

    const pilgrimageId = await findPilgrimageId(request, 'pielgrzymka-demo-2026')
    await seedWebSession(page, auth, pilgrimageId)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/chat')

    // Wiersz pokoju ma testid `chat-room-<id>` (bez myślników w id); nie łapiemy chat-room-header-*.
    await page
      .getByTestId(/^chat-room-[a-z0-9]+$/i)
      .filter({ hasText: 'Pielgrzymka Demonstracyjna 2026' })
      .click()
    await ackE2eeDialog(page)

    const authorAvatars = page.locator('.chat-msg-author .user-avatar img')
    await expect(authorAvatars.first()).toBeVisible({ timeout: 15_000 })
    await expect(authorAvatars.first()).toHaveAttribute('src', /^data:image\/svg\+xml;charset=utf-8,/)

    // Ten sam autor (nazwa) ma w każdej wiadomości ten sam awatar; co najmniej jeden autor pisze wielokrotnie.
    const authorLines = await page.locator('.chat-msg-author').evaluateAll((lines) =>
      lines.map((line) => ({
        name: (line.querySelector(':scope > span')?.textContent ?? '').trim(),
        src: line.querySelector('.user-avatar img')?.getAttribute('src') ?? null,
      })),
    )
    const withAvatar = authorLines.filter((line) => line.src !== null)
    expect(withAvatar.length).toBeGreaterThan(0)
    const srcByName = new Map<string, Set<string | null>>()
    for (const { name, src } of withAvatar) {
      srcByName.set(name, (srcByName.get(name) ?? new Set()).add(src))
    }
    expect([...srcByName.values()].every((sources) => sources.size === 1)).toBe(true)
    expect(withAvatar.length).toBeGreaterThan(srcByName.size)

    // Podpowiedź @: osoba ma awatar, pozycja „wszyscy” nie.
    const composer = page.getByTestId('chat-composer-input')
    await composer.fill('@')
    const menu = page.getByTestId('chat-mention-menu')
    await expect(menu).toBeVisible()
    await expect(menu.locator('.user-avatar img').first()).toBeVisible()
    const allItem = menu.locator('.chat-mention-menu-item', { hasText: 'Powiadom wszystkich' })
    await expect(allItem).toHaveCount(1)
    await expect(allItem.locator('.user-avatar')).toHaveCount(0)
    await composer.fill('')

    // Konsola bez błędów w normalnym (online) przepływie. Asercja MUSI być przed
    // celowym odcięciem sieci: Chrome loguje wtedy przerwane żądania
    // („Failed to load resource: net::ERR_FAILED”), co nie jest błędem aplikacji.
    expect(consoleErrors).toEqual([])

    // Offline: awatary są już załadowane z danych lokalnych (bez sieci).
    await context.setOffline(true)
    const allLoaded = await authorAvatars.evaluateAll((imgs) =>
      imgs.every((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0),
    )
    await context.setOffline(false)
    expect(allLoaded).toBe(true)

    // Ustawienia: żadnej akcji zmiany, resetu ani losowania awatara.
    await page.goto('/ustawienia')
    await expect(page.getByText('Ustawienia', { exact: false }).first()).toBeVisible()
    await expect(page.getByText(/awatar/i)).toHaveCount(0)

    expect(externalImages).toEqual([])
  })
})

// E2E transmisji mszy (issue #594, ADR-0105): odtwarzacz `/msza` naprzeciw
// prawdziwego Icecasta za Caddy. Scenariusze bez Icecasta (brak transmisji,
// gość, flaga grupy, odrzucony bilet) działają na zwykłym stosie E2E.
// Scenariusze ze strumieniem wymagają stosu z nakładką `docker-compose.e2e.yml`
// (Icecast na 127.0.0.1:18000) i zmiennych E2E_ICECAST_URL /
// E2E_ICECAST_SOURCE_PASSWORD — bez nich są pomijane z czytelnym powodem.
//
// Źródło testowe: `fixtures/live-mass-silence.mp3` (10 s ciszy, 24 kb/s, bez ID3,
// wygenerowane ffmpegiem — bez praw autorskich). Test wysyła je do Icecasta
// w tempie strumienia i może zerwać połączenie w połowie (scenariusz „słaby zasięg").
import { readFileSync } from 'node:fs'
import { request as httpRequest, type ClientRequest } from 'node:http'
import { join } from 'node:path'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const ICECAST_URL = process.env.E2E_ICECAST_URL ?? ''
const ICECAST_SOURCE_PASSWORD = process.env.E2E_ICECAST_SOURCE_PASSWORD ?? 'e2e-source-not-a-secret'
const ICE_CAST_SKIP = 'stos bez Icecasta: ustaw E2E_ICECAST_URL (docker-compose.e2e.yml)'

const FIXTURE = join(__dirname, 'fixtures', 'live-mass-silence.mp3')
/** Plik ma 10 s; wysyłamy 1/10 na sekundę, żeby Icecast dostał strumień w czasie rzeczywistym. */
const FIXTURE_SECONDS = 10

const fixture = readFileSync(FIXTURE)
const slice = Math.ceil(fixture.length / FIXTURE_SECONDS)

interface Source {
  /** Zrywa połączenie źródła — Icecast kończy transmisję, słuchacze dostają błąd. */
  stop: () => void
}

/** Wysyła źródło MP3 do Icecasta tokenem nadawcy z API (stream_auth). */
const startSource = async (token: string): Promise<Source> => {
  const url = new URL('/msza.mp3', ICECAST_URL)
  const req: ClientRequest = httpRequest({
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    method: 'PUT',
    headers: {
      Authorization: `Basic ${Buffer.from(`source:${token}`).toString('base64')}`,
      'Content-Type': 'audio/mpeg',
      'Ice-Name': 'E2E msza',
      'Ice-Public': '0',
    },
  })
  // Odrzucenie źródła (zły token) jest częścią scenariuszy — nie wywalamy testu z procesu.
  req.on('error', () => undefined)
  req.on('response', (res) => res.resume())

  let offset = 0
  const timer = setInterval(() => {
    const end = Math.min(offset + slice, fixture.length)
    req.write(fixture.subarray(offset, end))
    offset = end >= fixture.length ? 0 : end
  }, 1000)
  req.flushHeaders()

  return {
    stop: () => {
      clearInterval(timer)
      req.destroy()
    },
  }
}

const broadcasterToken = async (request: APIRequestContext, session: TestSession): Promise<string> => {
  const response = await request.post('/api/ordynariat/live-mass/broadcaster-token', {
    headers: { Authorization: session.token },
  })
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { token: string }).token
}

const statusLive = async (request: APIRequestContext): Promise<boolean> => {
  const response = await request.get('/api/ordynariat/live-mass/status')
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { live: boolean }).live
}

/** Icecast widzi źródło w `status-json.xsl` dopiero po pierwszej ramce. */
const expectLive = async (request: APIRequestContext, live: boolean): Promise<void> => {
  await expect.poll(() => statusLive(request), { timeout: 20_000, intervals: [250, 500, 1000] }).toBe(live)
}

const seedPilgrimSession = async (page: Page, session: TestSession, pilgrimageId?: string): Promise<void> => {
  await page.addInitScript(
    ([token, user, pid]) => {
      localStorage.setItem('ordynariat:web:token', token)
      localStorage.setItem('ordynariat:web:user', user)
      if (pid) localStorage.setItem('ordynariat:pilgrimage', pid)
    },
    [session.token, JSON.stringify(session.user), pilgrimageId ?? ''] as const,
  )
}

interface AudioState {
  src: string
  readyState: number
  paused: boolean
  currentTime: number
}

const audioState = (page: Page): Promise<AudioState | null> =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLAudioElement>('[data-testid="live-mass-audio"]')
    if (!el) return null
    return {
      src: el.getAttribute('src') ?? '',
      readyState: el.readyState,
      paused: el.paused,
      currentTime: el.currentTime,
    }
  })

test.describe('Msza na żywo — stan i dostęp', () => {
  test('brak transmisji: „Brak transmisji" bez błędu i bez odtwarzacza', async ({ page, request }) => {
    // Stos bez Icecasta zawsze raportuje brak transmisji; ze Icecastem czekamy,
    // aż poprzedni scenariusz zamknie źródło (Icecast zwalnia punkt montowania).
    await expect.poll(() => statusLive(request), { timeout: 20_000 }).toBe(false)
    await page.goto('/msza')

    const status = page.getByTestId('live-mass-status')
    await expect(status).toContainText('Brak transmisji')
    await expect(page.getByTestId('live-mass-listen')).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('gość widzi wejście do logowania, nie odtwarzacz', async ({ page }) => {
    await page.goto('/msza')

    const login = page.getByTestId('live-mass-login')
    await expect(login).toBeVisible()
    const box = await login.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(page.getByTestId('live-mass-listen')).toHaveCount(0)

    await login.click()
    await expect(page).toHaveURL(/\/logowanie/)
  })

  test('bilet słuchacza podrobiony: API odmawia i nie potwierdza Icecastowi', async ({ request }) => {
    // Icecast pyta tym endpointem o każdego słuchacza (listener_add).
    const response = await request.post('/api/ordynariat/live-mass/icecast/listener-auth', {
      form: { action: 'listener_add', mount: '/msza.mp3?ticket=podrobiony-bilet', pass: '' },
    })
    expect(response.status()).toBe(403)
    expect(response.headers()['icecast-auth-user']).toBeUndefined()
  })

  test('Icecast odrzuca podrobiony bilet w adresie strumienia', async ({ request }) => {
    test.skip(!ICECAST_URL, ICE_CAST_SKIP)
    const response = await request.get('/live/msza.mp3?ticket=podrobiony-bilet', {
      // Strumień nigdy nie startuje — interesuje nas tylko odmowa.
      maxRedirects: 0,
      timeout: 10_000,
      failOnStatusCode: false,
    })
    expect([401, 403]).toContain(response.status())
  })
})

test.describe('Msza na żywo — odtwarzanie z Icecasta', () => {
  test.skip(!ICECAST_URL, ICE_CAST_SKIP)

  test('zalogowany słyszy transmisję: bilet, strumień za Caddy i rosnący readyState', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000)
    const admin = await apiLogin(request, ADMIN_EMAIL)
    const source = await startSource(await broadcasterToken(request, admin))
    try {
      await expectLive(request, true)

      const pilgrim = await apiLogin(request, uniqueEmail('e2e-msza'))
      await seedPilgrimSession(page, pilgrim)
      await page.goto('/msza')
      await expect(page.getByTestId('live-mass-status')).toContainText('Na żywo')

      const ticketResponse = page.waitForResponse(
        (r) => r.url().includes('/api/ordynariat/live-mass/ticket') && r.status() === 200,
      )
      const streamResponse = page.waitForResponse((r) => r.url().includes('/live/msza.mp3'))
      await page.getByTestId('live-mass-listen').click()
      await ticketResponse
      const stream = await streamResponse
      expect(stream.status()).toBe(200)

      await expect
        .poll(async () => (await audioState(page))?.src ?? '', { timeout: 20_000 })
        .toContain('/live/msza.mp3?ticket=')
      // readyState >= 2 (HAVE_CURRENT_DATA) dowodzi, że przeglądarka zdekodowała dźwięk.
      await expect
        .poll(async () => (await audioState(page))?.readyState ?? 0, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2)
      await expect(page.getByText('Dźwięk gra także przy wygaszonym ekranie')).toBeVisible()
      await expect(page.getByTestId('live-mass-listen')).toContainText('Zatrzymaj')

      await page.getByTestId('live-mass-listen').click()
      await expect.poll(async () => (await audioState(page))?.paused, { timeout: 10_000 }).toBe(true)
    } finally {
      source.stop()
    }
  })

  test('zerwanie źródła: „Słaby zasięg — łączę ponownie…", potem powrót po wznowieniu', async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000)
    const admin = await apiLogin(request, ADMIN_EMAIL)
    const token = await broadcasterToken(request, admin)
    let source = await startSource(token)
    try {
      await expectLive(request, true)
      const pilgrim = await apiLogin(request, uniqueEmail('e2e-msza-drop'))
      await seedPilgrimSession(page, pilgrim)
      await page.goto('/msza')
      await page.getByTestId('live-mass-listen').click()
      await expect
        .poll(async () => (await audioState(page))?.readyState ?? 0, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2)

      source.stop()
      await expect(page.getByText('Słaby zasięg — łączę ponownie')).toBeVisible({ timeout: 20_000 })

      // Widok ponawia co 3 s (maks. 5 razy) — źródło musi wrócić w tym oknie.
      source = await startSource(token)
      await expectLive(request, true)
      await expect(page.getByText('Dźwięk gra także przy wygaszonym ekranie')).toBeVisible({
        timeout: 30_000,
      })
    } finally {
      source.stop()
    }
  })
})

test.describe('Msza na żywo — flaga grupy', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'dane stosu przygotowywane tylko dla Chromium')

  test('grupa z wyłączoną flagą `msza`: brak trasy w UI i 403 z API', async ({ page, request }) => {
    test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
    test.setTimeout(120_000)

    const admin = await apiLogin(request, ADMIN_EMAIL)
    const headers = { Authorization: admin.token }
    const pilgrimages = await request.get('/api/collections/pilgrimages/records?perPage=1', { headers })
    const pilgrimage = ((await pilgrimages.json()) as { items: Array<{ id: string; name: string }> }).items[0]
    if (!pilgrimage) throw new Error('stos E2E nie ma pielgrzymki (seed)')

    const groupResponse = await request.post('/api/collections/groups/records', {
      headers,
      data: {
        pilgrimage: pilgrimage.id,
        name: `E2E msza wyłączona ${Date.now()}`,
        color: '#112233',
        sort_order: 912,
        disabled_features: ['msza'],
      },
    })
    expect(groupResponse.ok(), await groupResponse.text()).toBe(true)
    const groupId = ((await groupResponse.json()) as { id: string }).id

    const pilgrim = await apiLogin(request, uniqueEmail('e2e-msza-flaga'))
    const patch = await request.patch(`/api/collections/users/records/${pilgrim.user.id}`, {
      headers,
      data: { role: 'user', assigned_pilgrimage: pilgrimage.id },
    })
    expect(patch.ok(), await patch.text()).toBe(true)
    const participant = await request.post('/api/collections/participants/records', {
      headers,
      data: {
        user: pilgrim.user.id,
        pilgrimage: pilgrimage.id,
        group: groupId,
        first_name: 'Jan',
        last_name: 'Testowy',
        email: uniqueEmail('e2e-msza-uczestnik'),
        phone: '600100200',
        consent_processing: true,
        consent_image: true,
        status: 'confirmed',
      },
    })
    expect(participant.ok(), await participant.text()).toBe(true)

    const ticket = await request.post('/api/ordynariat/live-mass/ticket', {
      headers: { Authorization: pilgrim.token },
    })
    expect(ticket.status()).toBe(403)

    await seedPilgrimSession(page, pilgrim, pilgrimage.id)
    await page.goto('/plan')
    await expect(page.getByTestId('bottom-nav')).toBeVisible()
    await page.goto('/msza')
    await expect(page).toHaveURL(/\/plan$/)
  })
})

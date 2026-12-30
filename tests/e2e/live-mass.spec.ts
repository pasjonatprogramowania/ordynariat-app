// E2E transmisji mszy (issue #594, ADR-0105): odtwarzacz `/msza` naprzeciw
// prawdziwego Icecasta za Caddy. Scenariusze bez Icecasta (brak transmisji,
// gość, flaga grupy, odrzucony bilet) działają na zwykłym stosie E2E.
// Scenariusze ze strumieniem wymagają stosu z nakładką `docker-compose.e2e.yml`
// (Icecast na 127.0.0.1:18000) i zmiennej E2E_ICECAST_URL — lokalnie bez niej
// są pomijane z czytelnym powodem, w CI to błąd konfiguracji.
//
// Źródło testowe: `fixtures/live-mass-silence.mp3` (10 s ciszy, 24 kb/s, 24 kHz mono jak
// u nadawcy, bez ID3, wygenerowane ffmpegiem — bez praw autorskich). Test wysyła je do Icecasta
// w tempie strumienia i może zerwać połączenie w połowie (scenariusz „słaby zasięg").
import { readFileSync } from 'node:fs'
import { get as httpGet, request as httpRequest, type ClientRequest } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, uniqueEmail, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const ICECAST_URL = process.env.E2E_ICECAST_URL ?? ''
const ICE_CAST_SKIP = 'stos bez Icecasta: ustaw E2E_ICECAST_URL (docker-compose.e2e.yml)'

// W CI stos E2E ma Icecast (docker-compose.e2e.yml) - brak adresu to błąd
// konfiguracji, nie ciche pominięcie. Lokalnie bez Icecasta scenariusze
// transmisji zostają pominięte.
if (process.env.CI && !ICECAST_URL) throw new Error('E2E_ICECAST_URL wymagany w CI (#594)')

const FIXTURE = fileURLToPath(new URL('./fixtures/live-mass-silence.mp3', import.meta.url))
/** Plik ma 10 s; wysyłamy 1/10 na sekundę, żeby Icecast dostał strumień w czasie rzeczywistym. */
const FIXTURE_SECONDS = 10

const fixture = readFileSync(FIXTURE)
const slice = Math.ceil(fixture.length / FIXTURE_SECONDS)

interface Source {
  /** Zrywa połączenie źródła — Icecast kończy transmisję, słuchacze dostają błąd. */
  stop: () => void
}

/**
 * Wysyła źródło MP3 do Icecasta tokenem nadawcy z API (stream_auth).
 * `preload` wysyła od razu cały plik, żeby Icecast miał zapas dla słuchacza.
 */
const startSource = (token: string, preload = false): Promise<Source> =>
  new Promise((resolve, reject) => {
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
    req.on('error', reject)
    req.on('response', (res) => {
      res.resume()
      if (res.statusCode !== 200) {
        req.destroy()
        reject(new Error(`Icecast odrzucił źródło: HTTP ${res.statusCode}`))
        return
      }
      if (preload) req.write(fixture)
      let offset = 0
      const timer = setInterval(() => {
        const end = Math.min(offset + slice, fixture.length)
        req.write(fixture.subarray(offset, end))
        offset = end >= fixture.length ? 0 : end
      }, 1000)
      resolve({
        stop: () => {
          clearInterval(timer)
          req.destroy()
        },
      })
    })
    // Bez chunked: Icecast przepisuje ramki chunked źródła do strumienia słuchaczy
    // i MP3 się psuje (odtwarzacz nie rusza). `useChunkedEncodingByDefault` to
    // pole wewnętrzne Node, nie API publiczne - po zmianie wersji Node sprawdź,
    // czy źródło nie idzie chunked (alternatywa: surowe żądanie przez `net`).
    req.useChunkedEncodingByDefault = false
    req.flushHeaders()
  })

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
    browserName,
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
      // WebKit nie pokazuje w Playwright żądań wysyłanych przez silnik mediów,
      // więc status strumienia sprawdzamy tylko na Chromium; odtwarzanie
      // dowodzą readyState i stan UI (działają w obu).
      const streamResponse =
        browserName === 'chromium' ? page.waitForResponse((r) => r.url().includes('/live/msza.mp3')) : null
      await page.getByTestId('live-mass-listen').click()
      await ticketResponse
      if (streamResponse) {
        const stream = await streamResponse
        expect(stream.status()).toBe(200)
        // Chromium od 161 ma w `src` adres blob: (ADR-0159), więc bilet widać tylko w żądaniu.
        expect(stream.url()).toContain('/live/msza.mp3?ticket=')
      } else {
        await expect
          .poll(async () => (await audioState(page))?.src ?? '', { timeout: 20_000 })
          .toContain('/live/msza.mp3?ticket=')
      }
      // readyState >= 2 (HAVE_CURRENT_DATA) dowodzi, że przeglądarka zdekodowała dźwięk.
      await expect
        .poll(async () => (await audioState(page))?.readyState ?? 0, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2)
      // WebKit zgłasza `playing` dopiero po większym zapasie danych niż Chromium.
      await expect(page.getByText('Dźwięk gra także przy wygaszonym ekranie')).toBeVisible({
        timeout: 30_000,
      })
      await expect(page.getByTestId('live-mass-listen')).toContainText('Zatrzymaj')

      await page.getByTestId('live-mass-listen').click()
      await expect.poll(async () => (await audioState(page))?.paused, { timeout: 10_000 }).toBe(true)
    } finally {
      source.stop()
    }
  })

  test.describe('Chromium od 161 (ADR-0159)', () => {
    // Przeglądarka z Playwrighta bywa starsza; ścieżkę wybiera numer wersji w nazwie.
    test.use({
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36',
    })

    test('strumień przez MediaSource gra i wraca po zerwaniu', async ({ page, request, browserName }) => {
      test.skip(browserName !== 'chromium', 'dotyczy tylko Chromium')
      test.setTimeout(120_000)
      const token = await broadcasterToken(request, await apiLogin(request, ADMIN_EMAIL))
      let source = await startSource(token)
      try {
        await expectLive(request, true)
        await seedPilgrimSession(page, await apiLogin(request, uniqueEmail('e2e-msza-mse')))
        await page.goto('/msza')
        await page.getByTestId('live-mass-listen').click()
        const playing = page.getByText('Dźwięk gra także przy wygaszonym ekranie')
        await expect(playing).toBeVisible({ timeout: 30_000 })
        expect((await audioState(page))?.src).toMatch(/^blob:/)

        source.stop()
        await expect(page.getByText('Słaby zasięg — łączę ponownie')).toBeVisible({ timeout: 30_000 })
        source = await startSource(token)
        await expect(playing).toBeVisible({ timeout: 45_000 })
      } finally {
        source.stop()
      }
    })
  })

  test('nowy słuchacz dostaje najpierw pełne ramki ciszy, potem zapas (ADR-0135)', async ({ request }) => {
    const intro = readFileSync(fileURLToPath(new URL('../../infra/icecast/msza-intro.mp3', import.meta.url)))
    // Cały plik minus blok zastąpiony wstępem i niepełny blok na końcu (po 1400 B).
    // Icecast bez zapasu wysyła tu tylko 3 kB/s, więc nie zdąży w limicie 3 s.
    const wanted = intro.length + fixture.length - 2 * 1400
    const admin = await apiLogin(request, ADMIN_EMAIL)
    const source = await startSource(await broadcasterToken(request, admin), true)
    try {
      await expectLive(request, true)
      const pilgrim = await apiLogin(request, uniqueEmail('e2e-msza-start'))
      const ticket = await request.post('/api/ordynariat/live-mass/ticket', {
        headers: { Authorization: pilgrim.token },
      })
      expect(ticket.status(), await ticket.text()).toBe(200)
      const { streamUrl } = (await ticket.json()) as { streamUrl: string }
      const start = await new Promise<Buffer>((resolve, reject) => {
        const parts: Buffer[] = []
        const url = new URL(streamUrl, test.info().project.use.baseURL)
        const req = httpGet(url, { signal: AbortSignal.timeout(3000) }, (res) => {
          if (res.statusCode !== 200) reject(new Error(`Strumień: HTTP ${res.statusCode}`))
          res.on('error', reject)
          res.on('data', (part: Buffer) => {
            parts.push(part)
            const all = Buffer.concat(parts)
            if (all.length < wanted) return
            resolve(all)
            req.destroy()
          })
        })
        req.on('error', reject)
      })
      expect(start.subarray(0, intro.length).equals(intro)).toBe(true)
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
    // Pasek dolny pokazuje się w układzie mobilnym (99% ruchu to telefony, § 14).
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/plan')
    await expect(page.getByTestId('bottom-nav')).toBeVisible()
    await page.goto('/msza')
    await expect(page).toHaveURL(/\/plan$/)
  })
})

test.describe('Audyt mobile /msza (AGENTS § 14)', () => {
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 390, height: 844 },
  ]) {
    test(`${viewport.width}×${viewport.height}, tryb ciemny: bez poziomego scrolla i celów < 44 px`, async ({
      page,
      request,
      browserName,
    }) => {
      test.skip(browserName !== 'chromium', 'audyt mierzony na Chromium; zrzuty w raporcie')
      await page.setViewportSize(viewport)
      const pilgrim = await apiLogin(request, uniqueEmail('e2e-msza-mobile'))
      await seedPilgrimSession(page, pilgrim)
      await page.addInitScript(() =>
        localStorage.setItem(
          'ordynariat:prefs',
          JSON.stringify({ dark: true, fontScale: 100, locale: 'pl' }),
        ),
      )
      await page.goto('/msza')
      await expect(page.getByTestId('live-mass-listen')).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

      const metrics = await page.evaluate(() => {
        const targets = [
          ...document.querySelectorAll<HTMLElement>(
            '.utd-live button, .utd-live [role="slider"], .utd-live a, .utd-live input',
          ),
        ]
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          smallTargets: targets
            .map((el) => {
              const rect = el.getBoundingClientRect()
              return {
                name: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.className,
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              }
            })
            .filter((t) => t.width < 44 || t.height < 44),
        }
      })
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
      expect(metrics.smallTargets).toEqual([])

      // Zrzuty tylko do katalogu raportu poza repo (E2E_AUDIT_DIR) — PNG nie trafia do gita.
      const auditDir = process.env.E2E_AUDIT_DIR
      if (auditDir) {
        await page.screenshot({
          path: join(auditDir, `msza-${viewport.width}x${viewport.height}-dark.png`),
          fullPage: true,
        })
      }
    })
  }
})

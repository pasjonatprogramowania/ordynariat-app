// ADR-0080 (#481, #482): testy integracyjne hooka Cloudflare Workers AI na prawdziwym PocketBase.
// Weryfikuje: deny-all na kolekcji `ai_provider_settings`, 401 gość, 403 pielgrzym/opiekun,
// maskowany GET/PUT admina + szyfrowanie at-rest + wpis w access_logs, oraz proxy chat/transcribe/ocr i 429.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { ensureTestServer } from './_server.mjs'
import { loginAs, superToken, uid } from './_auth.mjs'

let lastAuthHeader = ''
let mockCalls = []

const mockServer = http.createServer(async (req, res) => {
  const chunks = []
  for await (const ch of req) chunks.push(ch)
  const raw = Buffer.concat(chunks).toString('utf8')
  let body = {}
  try {
    body = raw ? JSON.parse(raw) : {}
  } catch {
    /* pusty lub niepoprawny JSON */
  }
  lastAuthHeader = String(req.headers.authorization || '')
  mockCalls.push({ url: req.url, body })

  if (JSON.stringify(body).includes('TRIGGER_429')) {
    res.writeHead(429, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: false, errors: [{ message: 'Daily neuron limit reached' }] }))
    return
  }
  if (req.url?.includes('gemma') && JSON.stringify(body).includes('TRIGGER_FALLBACK')) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: false, errors: [{ message: 'Model not found' }] }))
    return
  }
  if (req.url?.includes('whisper-large-v3-turbo')) {
    assert.equal(typeof body.audio, 'string', 'Whisper wymaga audio jako base64 string')
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: true, result: { text: 'Bonjour à tous' } }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  const isImage = JSON.stringify(body).includes('image_url')
  const content = isImage
    ? '{"extractedText":"Pax vobiscum","translatedText":"Pokój z wami"}'
    : 'Odpowiedź testowa Cloudflare.'
  res.end(
    JSON.stringify({
      success: true,
      result: { choices: [{ message: { role: 'assistant', content } }] },
    }),
  )
})

const fixedMockPort = Number(process.env.CLOUDFLARE_MOCK_PORT || 0)
await new Promise((resolve) => mockServer.listen(fixedMockPort, '127.0.0.1', resolve))
const mockPort = mockServer.address().port
const mockBase = `http://127.0.0.1:${mockPort}`
after(() => mockServer.close())

const externalPb = Boolean(process.env.PB_TEST_URL && process.env.CLOUDFLARE_MOCK_PORT)
const server = externalPb
  ? { base: process.env.PB_TEST_URL, cleanup: async () => {} }
  : await ensureTestServer({
      port: 8115,
      env: {
        CLOUDFLARE_ACCOUNT_ID: '',
        CLOUDFLARE_API_TOKEN: '',
        CLOUDFLARE_AI_API_BASE: mockBase,
        AI_SETTINGS_ENCRYPTION_KEY: 'test-ai-encryption-key-32-chars!',
        PB_RATE_LIMITS_DISABLED: '1',
      },
    })
after(() => server.cleanup())

const base = server.base

async function api(method, path, token, body) {
  const headers = {}
  if (token) headers.Authorization = token
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let parsed = null
  try {
    parsed = await r.json()
  } catch {
    /* pusta lub nie-JSON odpowiedź */
  }
  return { status: r.status, body: parsed, rawText: JSON.stringify(parsed || '') }
}

test('Cloudflare AI: deny-all na kolekcji, 401 gość, 403 nie-admin, admin PUT/GET maskowany + szyfrowanie + proxy AI', async () => {
  const su = await superToken(base)
  const pilgrim = await loginAs(base, `cf-user-${uid()}@example.com`)
  const guardian = await loginAs(base, `cf-guard-${uid()}@example.com`)
  const admin = await loginAs(base, `cf-admin-${uid()}@example.com`)

  assert.equal(
    (await api('PATCH', `/api/collections/users/records/${guardian.user.id}`, su, { role: 'opiekun' }))
      .status,
    200,
  )
  assert.equal(
    (await api('PATCH', `/api/collections/users/records/${admin.user.id}`, su, { role: 'admin' })).status,
    200,
  )

  // 1. Gość dostaje 401 na wszystkich endpointach Cloudflare (status, admin, proxy)
  for (const [m, p, b] of [
    ['GET', '/api/ordynariat/ai/cloudflare/status'],
    ['GET', '/api/ordynariat/admin/cloudflare-ai'],
    ['PUT', '/api/ordynariat/admin/cloudflare-ai', { enabled: true }],
    ['POST', '/api/ordynariat/ai/cloudflare/chat', { messages: [{ role: 'user', content: 'hi' }] }],
    [
      'POST',
      '/api/ordynariat/ai/cloudflare/transcribe',
      { audioBase64: 'UklGRg==', sourceLang: 'fr', targetLang: 'pl' },
    ],
    ['POST', '/api/ordynariat/ai/cloudflare/ocr', { text: 'Bonjour', sourceLang: 'fr', targetLang: 'pl' }],
  ]) {
    assert.equal((await api(m, p, null, b)).status, 401, `gość ${m} ${p}`)
  }

  // 2. Bezpośredni odczyt kolekcji `ai_provider_settings` z klienta jest zablokowany (403/404) nawet dla admina aplikacji
  assert.ok(
    [403, 404].includes(
      (await api('GET', '/api/collections/ai_provider_settings/records', admin.token)).status,
    ),
  )
  assert.ok(
    [403, 404].includes(
      (await api('GET', '/api/collections/ai_provider_settings/records', pilgrim.token)).status,
    ),
  )

  // 3. Pielgrzym i opiekun dostają 403 na konfiguracji admina
  assert.equal((await api('GET', '/api/ordynariat/admin/cloudflare-ai', pilgrim.token)).status, 403)
  assert.equal(
    (await api('PUT', '/api/ordynariat/admin/cloudflare-ai', pilgrim.token, { enabled: true })).status,
    403,
  )
  assert.equal((await api('GET', '/api/ordynariat/admin/cloudflare-ai', guardian.token)).status, 403)

  // 4. Przed konfiguracją status ma configured=false, a czat daje 503
  const statusBefore = await api('GET', '/api/ordynariat/ai/cloudflare/status', pilgrim.token)
  assert.equal(statusBefore.status, 200)
  assert.equal(statusBefore.body.configured, false)
  assert.equal(statusBefore.body.enabled, false)
  assert.equal(
    (
      await api('POST', '/api/ordynariat/ai/cloudflare/chat', pilgrim.token, {
        messages: [{ role: 'user', content: 'Cześć' }],
      })
    ).status,
    503,
  )

  // 5. Admin zapisuje klucz — surowy sekret nigdy nie wraca w odpowiedzi i jest zaszyfrowany w bazie
  const rawSecret = 'cf_super_secret_token_9876'
  const putRes = await api('PUT', '/api/ordynariat/admin/cloudflare-ai', admin.token, {
    enabled: true,
    accountId: '933951b8094a192aeba0cc314d0bcc63',
    apiToken: rawSecret,
    chatModel: '@cf/google/gemma-4-26b-a4b-it',
    chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    sttModel: '@cf/openai/whisper-large-v3-turbo',
    ocrModel: '@cf/google/gemma-4-26b-a4b-it',
  })
  assert.equal(putRes.status, 200)
  assert.equal(putRes.body.configured, true)
  assert.equal(putRes.body.enabled, true)
  assert.equal(putRes.body.apiTokenMasked, 'cf_****9876')
  assert.equal(putRes.body.apiTokenSource, 'db')
  assert.equal(putRes.rawText.includes(rawSecret), false, 'surowy token nie może wracać z PUT')

  const getRes = await api('GET', '/api/ordynariat/admin/cloudflare-ai', admin.token)
  assert.equal(getRes.status, 200)
  assert.equal(getRes.body.apiTokenMasked, 'cf_****9876')
  assert.equal(getRes.rawText.includes(rawSecret), false, 'surowy token nie może wracać z GET')

  // Sprawdź wpis w access_logs + brak jawnego sekretu w rekordzie PB
  const logs = await api(
    'GET',
    '/api/collections/access_logs/records?filter=' +
      encodeURIComponent('action="update_cloudflare_ai_config"'),
    su,
  )
  assert.equal(logs.status, 200)
  assert.ok(logs.body.items.length >= 1, 'zmiana konfiguracji zapisana w access_logs')

  const rawRows = await api('GET', '/api/collections/ai_provider_settings/records', su)
  assert.equal(rawRows.status, 200)
  assert.equal(rawRows.body.items.length, 1)
  assert.equal(
    JSON.stringify(rawRows.body.items[0]).includes(rawSecret),
    false,
    'token w bazie musi być zaszyfrowany',
  )

  // 6. Status dla zalogowanego pielgrzyma nie ujawnia accountId ani maski tokenu
  const statusAfter = await api('GET', '/api/ordynariat/ai/cloudflare/status', pilgrim.token)
  assert.equal(statusAfter.status, 200)
  assert.equal(statusAfter.body.configured, true)
  assert.equal(statusAfter.body.enabled, true)
  assert.equal('accountId' in statusAfter.body, false)
  assert.equal('apiTokenMasked' in statusAfter.body, false)

  // 7. Proxy /chat, fallback, /transcribe, /ocr i mapowanie 429
  mockCalls = []
  const chatRes = await api('POST', '/api/ordynariat/ai/cloudflare/chat', pilgrim.token, {
    messages: [{ role: 'user', content: 'Kiedy msza?' }],
  })
  assert.equal(chatRes.status, 200)
  assert.equal(chatRes.body.text, 'Odpowiedź testowa Cloudflare.')
  assert.equal(lastAuthHeader, `Bearer ${rawSecret}`)

  const fbRes = await api('POST', '/api/ordynariat/ai/cloudflare/chat', pilgrim.token, {
    messages: [{ role: 'user', content: 'TRIGGER_FALLBACK' }],
  })
  assert.equal(fbRes.status, 200)
  assert.equal(fbRes.body.model, '@cf/meta/llama-3.1-8b-instruct-fp8-fast')

  const trRes = await api('POST', '/api/ordynariat/ai/cloudflare/transcribe', pilgrim.token, {
    audioBase64: Buffer.from('RIFF').toString('base64'),
    sourceLang: 'fr',
    targetLang: 'pl',
  })
  assert.equal(trRes.status, 200)
  assert.equal(trRes.body.sourceText, 'Bonjour à tous')
  assert.equal(trRes.body.translatedText, 'Odpowiedź testowa Cloudflare.')

  const ocrRes = await api('POST', '/api/ordynariat/ai/cloudflare/ocr', pilgrim.token, {
    imageBase64: Buffer.from('PNG').toString('base64'),
    mimeType: 'image/png',
    sourceLang: 'la',
    targetLang: 'pl',
  })
  assert.equal(ocrRes.status, 200)
  assert.equal(ocrRes.body.extractedText, 'Pax vobiscum')
  assert.equal(ocrRes.body.translatedText, 'Pokój z wami')

  const limitRes = await api('POST', '/api/ordynariat/ai/cloudflare/chat', pilgrim.token, {
    messages: [{ role: 'user', content: 'TRIGGER_429' }],
  })
  assert.equal(limitRes.status, 429)
  assert.equal(limitRes.body.error, 'cloudflare.rateLimited')
})

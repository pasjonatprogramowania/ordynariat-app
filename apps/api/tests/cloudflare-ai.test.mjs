// Testy czystej logiki proxy Cloudflare Workers AI (ADR-0080, #481, #482).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const lib = require('../hooks/lib/cloudflareAi.js')

test('maskToken: maskuje sekret, zostawia tylko ostatnie 4 znaki dla dłuższych kluczy', () => {
  assert.equal(lib.maskToken(''), '')
  assert.equal(lib.maskToken('abc'), '****')
  assert.equal(lib.maskToken('12345678'), '****')
  assert.equal(lib.maskToken('cf_token_secret_9876'), 'cf_****9876')
})

test('isAdminUser: dopuszcza tylko admina lub superadmina', () => {
  assert.equal(lib.isAdminUser(null), false)
  assert.equal(lib.isAdminUser({ role: 'pielgrzym', is_superadmin: false }), false)
  assert.equal(lib.isAdminUser({ role: 'opiekun', is_superadmin: false }), false)
  assert.equal(lib.isAdminUser({ role: 'admin', is_superadmin: false }), true)
  assert.equal(lib.isAdminUser({ role: 'pielgrzym', is_superadmin: true }), true)
})

test('validateAdminConfigInput: waliduje accountId, modele i flagi', () => {
  const ok = lib.validateAdminConfigInput({
    enabled: true,
    accountId: ' 0123456789abcdef0123456789abcdef ',
    apiToken: ' cf_live_test_123456 ',
    chatModel: '@cf/google/gemma-4-26b-a4b-it',
    chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    sttModel: '@cf/openai/whisper-large-v3-turbo',
    ocrModel: '@cf/google/gemma-4-26b-a4b-it',
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.value.accountId, '0123456789abcdef0123456789abcdef')
  assert.equal(ok.value.apiToken, 'cf_live_test_123456')

  const badAccount = lib.validateAdminConfigInput({ accountId: 'zły account id!' })
  assert.equal(badAccount.ok, false)

  const badModel = lib.validateAdminConfigInput({ chatModel: 'https://evil.example/model' })
  assert.equal(badModel.ok, false)
})

test('sanitizeChatMessages: przycina historię do 6 ostatnich wiadomości i zachowuje system', () => {
  const messages = [
    { role: 'system', content: 'Jesteś pomocnikiem pielgrzyma.' },
    ...Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Wiadomość ${i + 1}`,
    })),
  ]
  const trimmed = lib.sanitizeChatMessages(messages, 6)
  assert.equal(trimmed.length, 7)
  assert.equal(trimmed[0].role, 'system')
  assert.equal(trimmed[1].content, 'Wiadomość 5')
  assert.equal(trimmed[6].content, 'Wiadomość 10')

  assert.equal(lib.clampMaxTokens(99999), 1024)
  assert.equal(lib.clampMaxTokens(12), 64)
  assert.equal(lib.clampMaxTokens(undefined), 512)
})

test('validateTranscribeInput i validateOcrInput: wymagają poprawnych danych i ograniczają rozmiar', () => {
  assert.equal(lib.validateTranscribeInput({}).ok, false)
  const tr = lib.validateTranscribeInput({
    audioBase64: 'UklGRg==',
    sourceLang: 'fr',
    targetLang: 'pl',
  })
  assert.equal(tr.ok, true)
  assert.equal(tr.value.sourceLang, 'fr')

  assert.equal(lib.validateOcrInput({}).ok, false)
  const ocrText = lib.validateOcrInput({ text: 'Bonjour', sourceLang: 'fr', targetLang: 'pl' })
  assert.equal(ocrText.ok, true)
  const ocrImg = lib.validateOcrInput({
    imageBase64: 'iVBORw0KGgo=',
    mimeType: 'image/png',
    sourceLang: 'fr',
    targetLang: 'pl',
  })
  assert.equal(ocrImg.ok, true)
})

test('takeRateLimit: ogranicza liczbę żądań per użytkownik i otwiera po oknie', () => {
  lib.resetRateLimits()
  const now = 1000
  for (let i = 0; i < 60; i += 1) {
    assert.equal(lib.takeRateLimit('u1', now), true)
  }
  assert.equal(lib.takeRateLimit('u1', now), false)
  assert.equal(lib.takeRateLimit('u2', now), true)
  assert.equal(lib.takeRateLimit('u1', now + 60 * 60 * 1000 + 1), true)
})

test('resolveApiBase: chroni przed SSRF poza środowiskiem testowym', () => {
  assert.equal(
    lib.resolveApiBase('https://evil.example/v4', 'production'),
    'https://api.cloudflare.com/client/v4',
  )
  assert.equal(
    lib.resolveApiBase('http://127.0.0.1:19999', 'production'),
    'https://api.cloudflare.com/client/v4',
  )
  assert.equal(lib.resolveApiBase('http://127.0.0.1:19999', 'test'), 'http://127.0.0.1:19999')
})

test('mapCloudflareError: mapuje 429/limit neuronów i czyta odpowiedzi Workers AI', () => {
  assert.deepEqual(lib.mapCloudflareError(429, { errors: [{ message: 'Daily limit reached' }] }), {
    status: 429,
    code: 'cloudflare.rateLimited',
  })
  assert.equal(lib.extractChatText({ result: { response: 'Cześć!' } }), 'Cześć!')
  assert.equal(
    lib.extractChatText({ result: { choices: [{ message: { content: 'Odpowiedź Gemma' } }] } }),
    'Odpowiedź Gemma',
  )
  assert.equal(lib.extractTranscriptText({ result: { text: 'Bonjour à tous' } }), 'Bonjour à tous')
  assert.equal(lib.extractTranslatedText({ result: { translated_text: 'Dzień dobry' } }), 'Dzień dobry')
})

test('buildChatPayload: wyłącza reasoning w Gemma 4 i nie dokleja go do Llama', () => {
  const gemma = lib.buildChatPayload(
    [{ role: 'user', content: 'Cześć' }],
    '@cf/google/gemma-4-26b-a4b-it',
    384,
  )
  assert.deepEqual(gemma.chat_template_kwargs, { enable_thinking: false })
  assert.equal(gemma.max_tokens, 384)

  const llama = lib.buildChatPayload(
    [{ role: 'user', content: 'Cześć' }],
    '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    384,
  )
  assert.equal(llama.chat_template_kwargs, undefined)
})

test('base64ToBytes i parseOcrResponse: dekoduje bajty i parsuje JSON lub zwykły tekst', () => {
  assert.deepEqual(lib.base64ToBytes('SGVsbG8='), [72, 101, 108, 108, 111])
  assert.deepEqual(
    lib.parseOcrResponse('```json\n{"extractedText":"Bonjour","translatedText":"Cześć"}\n```'),
    {
      extractedText: 'Bonjour',
      translatedText: 'Cześć',
    },
  )
  assert.deepEqual(lib.parseOcrResponse('Samo tłumaczenie'), {
    extractedText: 'Samo tłumaczenie',
    translatedText: 'Samo tłumaczenie',
  })
})

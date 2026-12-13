import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWorkerHandler, resetWorkerRateLimits } from '../src/index.mjs'

function makeFetchMock(validToken = 'pb-valid-token') {
  return async (_url, init) => {
    if (init?.headers?.Authorization === `Bearer ${validToken}`) {
      return new Response(JSON.stringify({ record: { id: 'user-123' } }), { status: 200 })
    }
    return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 })
  }
}

const baseEnv = (ai) => ({
  PB_URL: 'https://api.example.com',
  ALLOWED_ORIGIN: 'https://app.example.com',
  CLOUDFLARE_CHAT_MODEL: '@cf/google/gemma-4-26b-a4b-it',
  CLOUDFLARE_CHAT_FALLBACK_MODEL: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  AI: ai,
})

test('ai-proxy worker: odrzuca anonima (401) i obsługuje CORS OPTIONS', async () => {
  resetWorkerRateLimits()
  const worker = createWorkerHandler({ fetchImpl: makeFetchMock() })
  const env = baseEnv({ run: async () => ({ response: 'ok' }) })

  const preflight = await worker.fetch(
    new Request('https://proxy.example.com/chat', {
      method: 'OPTIONS',
      headers: { Origin: 'https://app.example.com' },
    }),
    env,
  )
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://app.example.com')

  const unauth = await worker.fetch(
    new Request('https://proxy.example.com/chat', {
      method: 'POST',
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Cześć' }] }),
    }),
    env,
  )
  assert.equal(unauth.status, 401)
})

test('ai-proxy worker: /chat używa fallbacku gdy model główny zawiedzie i mapuje 429', async () => {
  resetWorkerRateLimits()
  const seenModels = []
  const worker = createWorkerHandler({ fetchImpl: makeFetchMock() })
  const env = baseEnv({
    run: async (model) => {
      seenModels.push(model)
      if (model.includes('gemma')) throw new Error('model unavailable')
      return { response: 'Pokój i dobro!' }
    },
  })

  const ok = await worker.fetch(
    new Request('https://proxy.example.com/chat', {
      method: 'POST',
      headers: { Authorization: 'Bearer pb-valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Kiedy msza?' }] }),
    }),
    env,
  )
  assert.equal(ok.status, 200)
  const data = await ok.json()
  assert.equal(data.text, 'Pokój i dobro!')
  assert.equal(data.model, '@cf/meta/llama-3.1-8b-instruct-fp8-fast')
  assert.equal(seenModels.length, 2)

  const quotaWorker = createWorkerHandler({ fetchImpl: makeFetchMock() })
  const quotaEnv = baseEnv({
    run: async () => {
      const err = new Error('Daily Neuron limit exceeded')
      err.status = 429
      throw err
    },
  })
  const limited = await quotaWorker.fetch(
    new Request('https://proxy.example.com/chat', {
      method: 'POST',
      headers: { Authorization: 'Bearer pb-valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Test' }] }),
    }),
    quotaEnv,
  )
  assert.equal(limited.status, 429)
})

test('ai-proxy worker: /transcribe i /ocr zwracają oczekiwane kontrakty', async () => {
  resetWorkerRateLimits()
  const worker = createWorkerHandler({ fetchImpl: makeFetchMock() })
  const env = baseEnv({
    run: async (model) => {
      if (model.includes('whisper')) return { text: 'Bonjour' }
      return { response: '{"extractedText":"Pax","translatedText":"Pokój"}' }
    },
  })

  const tr = await worker.fetch(
    new Request('https://proxy.example.com/transcribe', {
      method: 'POST',
      headers: { Authorization: 'Bearer pb-valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: btoa('RIFF'), sourceLang: 'fr', targetLang: 'pl' }),
    }),
    env,
  )
  assert.equal(tr.status, 200)
  const trJson = await tr.json()
  assert.equal(trJson.sourceText, 'Bonjour')
  assert.ok(trJson.translatedText)

  const ocr = await worker.fetch(
    new Request('https://proxy.example.com/ocr', {
      method: 'POST',
      headers: { Authorization: 'Bearer pb-valid-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: btoa('PNG'),
        mimeType: 'image/png',
        sourceLang: 'la',
        targetLang: 'pl',
      }),
    }),
    env,
  )
  assert.equal(ocr.status, 200)
  assert.deepEqual(await ocr.json(), {
    extractedText: 'Pax',
    translatedText: 'Pokój',
    model: '@cf/google/gemma-4-26b-a4b-it',
  })
})

// Klient i pętla workera (ADR-0065): rozpoznawanie błędów poświadczeń.
// Token konta technicznego wygasa, więc pętla musi ponowić logowanie.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPbClient, isAuthError } from '../src/worker.mjs'

test('isAuthError: 401/403 to wygasłe poświadczenie, inne błędy nie', () => {
  assert.equal(isAuthError(new Error('GET /api/collections/recordings/records → 401')), true)
  assert.equal(isAuthError(new Error('PATCH /api/collections/recordings/records/r1 → 403')), true)
  assert.equal(isAuthError(new Error('GET /api/collections/recordings/records → 500')), false)
  assert.equal(isAuthError(new Error('pobranie oryginału → 404')), false)
  assert.equal(isAuthError(undefined), false)
})

test('downloadSource: zapisuje strumień odpowiedzi do pliku', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'media-worker-client-'))
  const file = join(dir, 'source.wav')
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/files/token')) {
      return new Response(JSON.stringify({ token: 'test' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('abc', { status: 200 })
  }
  try {
    const client = createPbClient({ baseUrl: 'http://test' })
    await client.downloadSource({ id: 's1', file: 'a.wav' }, file)
    assert.equal(await readFile(file, 'utf8'), 'abc')
  } finally {
    globalThis.fetch = originalFetch
    await rm(dir, { recursive: true, force: true })
  }
})

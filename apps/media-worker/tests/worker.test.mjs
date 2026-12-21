// Klient i pętla workera (ADR-0069): rozpoznawanie błędów poświadczeń.
// Token konta technicznego wygasa, więc pętla musi ponowić logowanie.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPbClient, isAuthError, withTimeout } from '../src/worker.mjs'

test('isAuthError: 401/403 to wygasłe poświadczenie, inne błędy nie', () => {
  assert.equal(isAuthError(new Error('GET /api/collections/recordings/records → 401')), true)
  assert.equal(isAuthError(new Error('PATCH /api/collections/recordings/records/r1 → 403')), true)
  assert.equal(isAuthError(new Error('GET /api/collections/recordings/records → 500')), false)
  assert.equal(isAuthError(new Error('pobranie oryginału → 404')), false)
  assert.equal(isAuthError(undefined), false)
})

test('withTimeout: zwraca wynik i odrzuca po terminie z kodem cycle_timeout', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 50), 'ok')
  await assert.rejects(withTimeout(new Promise(() => {}), 30), (error) => {
    assert.equal(error.code, 'cycle_timeout')
    return true
  })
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

test('refreshAuth: podmienia token przy 200 i rzuca błąd autoryzacji przy 401', async () => {
  const originalFetch = globalThis.fetch
  const seenAuth = []
  let mode = 'ok'
  globalThis.fetch = async (url, init) => {
    seenAuth.push(init?.headers?.Authorization ?? '')
    const path = new URL(String(url)).pathname
    if (path.endsWith('/auth-with-password')) {
      return new Response(JSON.stringify({ token: 'tok-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (path.endsWith('/auth-refresh')) {
      if (mode === 'revoked') return new Response('unauthorized', { status: 401 })
      return new Response(JSON.stringify({ token: 'tok-2' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ items: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  try {
    const client = createPbClient({ baseUrl: 'http://test' })
    await client.login('w@example.com', 'pass')
    await client.refreshAuth()
    await client.listByStatus('pending')
    assert.deepEqual(seenAuth, ['', 'tok-1', 'tok-2'])

    mode = 'revoked'
    await assert.rejects(client.refreshAuth(), (error) => isAuthError(error))
  } finally {
    globalThis.fetch = originalFetch
  }
})

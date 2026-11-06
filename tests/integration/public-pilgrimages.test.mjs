// PR-01: publiczna lista pielgrzymek do zapisu gościa.
//
// Endpoint `/api/ordynariat/pilgrimages/public` jest jedynym publicznym
// odczytem kolekcji `pilgrimages`. Sprawdza, że:
// - zwraca wyłącznie opublikowane pielgrzymki (szkic i archiwum są ukryte),
// - nie ujawnia danych kontaktowych organizatora ani tokenu ICS,
// - pokazuje też pielgrzymkę z zamkniętymi zapisami (UI wyjaśnia stan).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8109, env: { APP_ENV: 'test' } })
after(() => cleanup())

let published
let draft
let archived
let closed

async function setup() {
  if (published) return
  const su = await superToken(base)
  published = await makePilgrimageApi(base, su, {
    name: `Pielgrzymka publiczna ${uid()}`,
    contact_email: 'organizator@example.org',
    contact_phone: '+48 000 000 123',
    privacy_policy_url: 'https://example.org/rodo',
    ical_token: 'a'.repeat(32),
  })
  closed = await makePilgrimageApi(base, su, {
    name: `Pielgrzymka zamknięta ${uid()}`,
    enrollment_open: false,
  })
  draft = await makePilgrimageApi(base, su, {
    name: `Pielgrzymka szkic ${uid()}`,
    status: 'draft',
  })
  archived = await makePilgrimageApi(base, su, {
    name: `Pielgrzymka archiwum ${uid()}`,
    status: 'archived',
  })
}

test('anonim widzi tylko opublikowane pielgrzymki', async () => {
  await setup()
  const response = await fetch(`${base}/api/ordynariat/pilgrimages/public`)
  assert.equal(response.status, 200)
  const body = await response.json()
  const ids = (body.items || []).map((item) => item.id)

  assert.ok(ids.includes(published.id), 'brak pielgrzymki opublikowanej')
  assert.ok(ids.includes(closed.id), 'brak pielgrzymki z zamkniętymi zapisami')
  assert.ok(!ids.includes(draft.id), 'szkic nie może być publiczny')
  assert.ok(!ids.includes(archived.id), 'archiwum nie może być publiczne')
})

test('publiczna lista nie ujawnia danych kontaktowych ani tokenu ICS', async () => {
  await setup()
  const response = await fetch(`${base}/api/ordynariat/pilgrimages/public`)
  const text = await response.text()
  const body = JSON.parse(text)
  const item = body.items.find((entry) => entry.id === published.id)

  assert.ok(item, 'brak pielgrzymki w odpowiedzi')
  assert.equal(item.enrollment_open, true)
  assert.equal(item.privacy_policy_url, 'https://example.org/rodo')
  assert.ok(!text.includes('organizator@example.org'), 'wyciek e-maila organizatora')
  assert.ok(!text.includes('+48 000 000 123'), 'wyciek telefonu organizatora')
  assert.ok(!text.includes('a'.repeat(32)), 'wyciek tokenu ICS')
})

test('pielgrzymka z zamkniętymi zapisami ma enrollment_open=false', async () => {
  await setup()
  const response = await fetch(`${base}/api/ordynariat/pilgrimages/public`)
  const body = await response.json()
  const item = body.items.find((entry) => entry.id === closed.id)

  assert.ok(item, 'brak pielgrzymki w odpowiedzi')
  assert.equal(item.enrollment_open, false)
})

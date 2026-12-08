import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8095 })
after(() => cleanup())

const post = (path, token, body, key) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
      ...(key ? { 'X-Idempotency-Key': key } : {}),
    },
    body: JSON.stringify(body),
  })

test('X-Idempotency-Key: drugi identyczny zapis dostaje 200 z tym samym id, rekord powstaje raz', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-${uid()}` })
  const body = {
    pilgrimage: pilgrimage.id,
    first_name: 'Jan',
    last_name: 'Idempotentny',
    email: `idem-${uid()}@example.com`,
    phone: '500100100',
    status: 'confirmed',
    consent_processing: true,
    consent_version: '2026-10-11-v1',
  }
  const key = `idem-key-${uid()}`
  const first = await post('/api/collections/participants/records', admin, body, key)
  assert.equal(first.status, 200)
  const firstBody = await first.json()
  const second = await post('/api/collections/participants/records', admin, body, key)
  assert.equal(second.status, 200)
  const secondBody = await second.json()
  assert.equal(secondBody.id, firstBody.id)

  const list = await fetch(
    `${base}/api/collections/participants/records?filter=${encodeURIComponent(`email="${body.email}"`)}`,
    { headers: { Authorization: admin } },
  ).then((response) => response.json())
  assert.equal(list.totalItems, 1)
})

import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8093,
  env: {
    RETENTION_EXECUTE: 'true',
    RETENTION_REPORT_TO: 'retencja@example.com',
    RETENTION_GRACE_DAYS: '30',
    APP_ENV: 'development',
  },
})
after(() => cleanup())

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function createParticipant(token, pilgrimageId, email) {
  const response = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pilgrimage: pilgrimageId,
      first_name: 'Jan',
      last_name: 'Retencyjny',
      email,
      phone: '500100100',
      status: 'confirmed',
      consent_processing: true,
      consent_version: '2026-10-11-v1',
    }),
  })
  const text = await response.text()
  assert.equal(response.status, 200, text)
  return JSON.parse(text)
}

async function runRetention(token, execute = true) {
  const response = await fetch(`${base}/api/ordynariat/retention/run${execute ? '?execute=1' : ''}`, {
    method: 'POST',
    headers: { Authorization: token },
  })
  return { status: response.status, body: await response.json() }
}

async function list(token, collection, filter = '') {
  const query = filter ? `?filter=${encodeURIComponent(filter)}&perPage=200` : '?perPage=200'
  const response = await fetch(`${base}/api/collections/${collection}/records${query}`, {
    headers: { Authorization: token },
  })
  return response.json()
}

const oldDate = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString()

test('R-03: raport przed usunięciem i 30 dni karencji', async () => {
  const admin = await superToken(base)
  const tag = uid()
  const pilgrimage = await makePilgrimageApi(base, admin, {
    end_date: oldDate,
    retention_months: 12,
    status: 'published',
  })
  const participant = await createParticipant(admin, pilgrimage.id, `ret-${tag}@example.com`)

  const first = await runRetention(admin, true)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.ok(first.body.reportId)
  assert.ok(first.body.recordCount >= 1)

  // Przed upływem karencji nic nie znika.
  const stillThere = await fetch(`${base}/api/collections/participants/records/${participant.id}`, {
    headers: { Authorization: admin },
  })
  assert.equal(stillThere.status, 200)

  // Symulujemy upływ 30 dni: raport staje się wymagalny.
  const patch = await fetch(`${base}/api/collections/retention_reports/records/${first.body.reportId}`, {
    method: 'PATCH',
    headers: { Authorization: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planned_for: '2020-01-01T00:00:00.000Z' }),
  })
  assert.equal(patch.status, 200, await patch.text())

  const second = await runRetention(admin, true)
  assert.equal(second.status, 200, JSON.stringify(second.body))
  assert.ok(second.body.executed.total >= 1, JSON.stringify(second.body))

  const gone = await fetch(`${base}/api/collections/participants/records/${participant.id}`, {
    headers: { Authorization: admin },
  })
  assert.equal(gone.status, 404)

  const reports = await list(admin, 'retention_reports')
  const executed = reports.items.filter((row) => row.id === first.body.reportId)[0]
  assert.equal(executed.status, 'executed')
  assert.ok(executed.executed_at)

  const logs = await list(admin, 'access_logs', "action = 'delete_data'")
  assert.ok(logs.items.some((row) => row.record_count >= 1))
})

test('R-03: ponowne uruchomienie nie tworzy drugiego raportu (idempotencja)', async () => {
  const admin = await superToken(base)
  const first = await runRetention(admin, false)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  const before = await list(admin, 'retention_reports')
  const second = await runRetention(admin, false)
  assert.equal(second.status, 200, JSON.stringify(second.body))
  const after = await list(admin, 'retention_reports')
  assert.equal(after.totalItems, before.totalItems)
  assert.equal(second.body.created, false)
})

test('R-03: retention_months=24 jest odrzucone i zgłoszone', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, {
    end_date: oldDate,
    retention_months: 24,
    status: 'published',
  })
  void pilgrimage
  const result = await runRetention(admin, false)
  assert.equal(result.status, 200)
  assert.match(result.body.warnings.join(' '), /24/)
})

test('R-03 NEGATYWNY: rekord spoza raportu nie jest usuwany', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, {
    end_date: oldDate,
    retention_months: 12,
    status: 'published',
  })
  const first = await runRetention(admin, false)
  const newcomer = await createParticipant(admin, pilgrimage.id, `ret-new-${uid()}@example.com`)
  const patch = await fetch(`${base}/api/collections/retention_reports/records/${first.body.reportId}`, {
    method: 'PATCH',
    headers: { Authorization: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planned_for: '2020-01-01T00:00:00.000Z' }),
  })
  assert.equal(patch.status, 200)
  await runRetention(admin, true)
  // Nowy rekord nie był w scope_json żadnego raportu - musi pozostać.
  const response = await fetch(`${base}/api/collections/participants/records/${newcomer.id}`, {
    headers: { Authorization: admin },
  })
  assert.equal(response.status, 200)
})

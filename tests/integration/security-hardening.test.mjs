// Testy negatywne hardeningu bezpieczeństwa (ADR-0030).
//
// Każdy test dowodzi, że ścieżka opisana w audycie jest zamknięta:
// eskalacja konta, wyliczalny kod RODO, mass assignment zapisu, IDOR przy
// usuwaniu, globalna retencja, obca subskrypcja push, obcy link iCal,
// fałszywy wpis w logu oraz blokada prób OTP.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8108,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1040',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
    RETENTION_EXECUTE: 'false',
    CONSENT_VERSION: '2026-10-11-v1',
    PB_RATE_LIMITS_DISABLED: '1',
    APP_ENV: 'test',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
  },
})
after(() => cleanup())
const sink = await startSink(1040)
after(() => sink.stop())

const json = (token, extra = {}) => ({
  ...(token ? { Authorization: token } : {}),
  'Content-Type': 'application/json',
  ...extra,
})

async function api(method, path, token, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: json(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await response.json()
  } catch {
    // brak ciała (204/404)
  }
  return { status: response.status, body: data }
}

async function createUserViaSuperuser(su, overrides = {}) {
  const email = `hard-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
    role: 'user',
    ...overrides,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const session = await loginAs(base, email)
  return { id: created.body.id, email, token: session.token }
}

let su
let pgA
let pgB
let groupA
let adminA
let adminSamePilgrimage
let userA
let appSuper

async function setup() {
  if (su) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su, { name: 'Hardening A' })
  pgB = await makePilgrimageApi(base, su, { name: 'Hardening B' })
  groupA = (
    await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pgA.id,
      name: 'Grupa A',
      color: '#35444C',
    })
  ).body
  adminA = await createUserViaSuperuser(su, {
    role: 'admin',
    assigned_pilgrimage: pgA.id,
  })
  adminSamePilgrimage = await createUserViaSuperuser(su, {
    role: 'admin',
    assigned_pilgrimage: pgA.id,
  })
  userA = await createUserViaSuperuser(su, { assigned_pilgrimage: pgA.id })
  appSuper = await createUserViaSuperuser(su, {
    role: 'admin',
    assigned_pilgrimage: '',
    is_superadmin: true,
  })
  assert.ok(groupA?.id && adminA?.id && userA?.id && appSuper?.id)
}

const participantPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  first_name: 'Jan',
  last_name: 'Testowy',
  email: `uczestnik-${uid()}@example.com`,
  phone: '600100200',
  military_unit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consent_processing: true,
  consent_image: true,
  consent_version: '2026-10-11-v1',
  ...extra,
})

test('#1 admin nie zmienia e-maila superadministratora ani innego admina', async () => {
  await setup()
  const superEmail = await api('PATCH', `/api/collections/users/records/${appSuper.id}`, adminA.token, {
    email: `przejecie-${uid()}@example.com`,
  })
  assert.ok([403, 404].includes(superEmail.status), `superadmin: ${superEmail.status}`)

  const otherAdmin = await api(
    'PATCH',
    `/api/collections/users/records/${adminSamePilgrimage.id}`,
    adminA.token,
    { email: `przejecie-${uid()}@example.com`, verified: true },
  )
  assert.ok([403, 404].includes(otherAdmin.status), `inny admin: ${otherAdmin.status}`)

  const verified = await api('PATCH', `/api/collections/users/records/${userA.id}`, adminA.token, {
    verified: true,
  })
  if (verified.status === 200) {
    const after = await api('GET', `/api/collections/users/records/${userA.id}`, su)
    assert.equal(after.body.verified, false, 'admin nie może ustawić verified=true')
  } else {
    assert.equal(verified.status, 403)
  }
})

test('#1 anonim nie tworzy konta przez publiczny POST', async () => {
  await setup()
  const email = `verified-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', '', {
    email,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
    role: 'admin',
    verified: true,
  })
  // Odmowa reguły create (wyrażenie): PB zwraca 400 z pustym data, nie 403.
  assert.ok([400, 403, 404].includes(created.status), `publiczny POST: ${created.status}`)
  const stored = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`,
    su,
  )
  assert.equal(stored.status, 200)
  assert.equal(stored.body.totalItems, 0, 'konto powstało mimo zamkniętej rejestracji')
})

test('#2 kod usunięcia konta nie jest wyliczalny z tokenu i expiresAt', async () => {
  await setup()
  const requested = await api('POST', '/api/ordynariat/gdpr/deletion-request', userA.token, {
    email: userA.email,
    confirmText: userA.email,
  })
  assert.equal(requested.status, 200, JSON.stringify(requested.body))
  const codeResponse = await fetch(
    `${base}/api/ordynariat/test/last-deletion-code?token=${encodeURIComponent(requested.body.token)}`,
  )
  assert.equal(codeResponse.status, 200)
  const { code } = await codeResponse.json()
  assert.match(code, /^\d{6}$/)

  const createdAt = Date.parse(requested.body.expiresAt) - 15 * 60 * 1000
  let oldStyle = null
  for (let offset = 0; offset <= 50; offset += 1) {
    const candidate = String(
      parseInt(
        createHash('sha256')
          .update(`${requested.body.token}:${createdAt + offset}`)
          .digest('hex')
          .slice(0, 8),
        16,
      ) % 1000000,
    ).padStart(6, '0')
    if (candidate === code) oldStyle = candidate
  }
  assert.equal(oldStyle, null, 'kod nadal wynika z tokenu i znacznika czasu')
})

test('#3 uczestnik nie ustawia statusu confirmed ani grupy przy tworzeniu', async () => {
  await setup()
  const created = await api('POST', '/api/collections/participants/records', '', {
    ...participantPayload(pgA.id),
    status: 'confirmed',
    group: groupA.id,
    notes: 'notatka klienta',
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.notEqual(created.body.status, 'confirmed')
  assert.ok(['pending', 'waitlist'].includes(created.body.status), created.body.status)
  assert.ok(!created.body.group, `grupa nie może zostać ustawiona: ${created.body.group}`)
  assert.ok(!created.body.notes, `notatki organizatora: ${created.body.notes}`)
})

test('#3 anonim nie tworzy dwóch zapisów na ten sam e-mail', async () => {
  await setup()
  const email = `duplikat-${uid()}@example.com`
  const first = await api('POST', '/api/collections/participants/records', '', {
    ...participantPayload(pgA.id, { email }),
  })
  assert.equal(first.status, 200, JSON.stringify(first.body))
  const second = await api('POST', '/api/collections/participants/records', '', {
    ...participantPayload(pgA.id, { email }),
  })
  assert.equal(second.status, 400, `drugi zapis: ${second.status}`)
})

test('#4 delete-participant nie usuwa uczestnika obcej pielgrzymki', async () => {
  await setup()
  const foreign = await api('POST', '/api/collections/participants/records', su, {
    ...participantPayload(pgB.id, { status: 'confirmed' }),
  })
  assert.equal(foreign.status, 200, JSON.stringify(foreign.body))
  const deleted = await api('POST', '/api/ordynariat/delete-participant', adminA.token, {
    participantId: foreign.body.id,
    confirmationName: 'Testowy',
  })
  assert.equal(deleted.status, 403)
  const still = await api('GET', `/api/collections/participants/records/${foreign.body.id}`, su)
  assert.equal(still.status, 200)
})

test('#4 delete-participant nie usuwa konta administratora', async () => {
  await setup()
  const participant = await api('POST', '/api/collections/participants/records', su, {
    ...participantPayload(pgA.id, { user: adminSamePilgrimage.id, status: 'confirmed' }),
  })
  assert.equal(participant.status, 200, JSON.stringify(participant.body))
  const deleted = await api('POST', '/api/ordynariat/delete-participant', adminA.token, {
    participantId: participant.body.id,
    confirmationName: 'Testowy',
  })
  assert.equal(deleted.status, 403)
  const account = await api('GET', `/api/collections/users/records/${adminSamePilgrimage.id}`, su)
  assert.equal(account.status, 200)
})

test('#6 PocketBase ufa nagłówkowi X-Forwarded-For ustawianemu przez Caddy', async () => {
  await setup()
  const settings = await api('GET', '/api/settings', su)
  assert.equal(settings.status, 200)
  assert.deepEqual(settings.body.trustedProxy, {
    headers: ['X-Forwarded-For'],
    useLeftmostIP: false,
  })
})

test('#5 retencję uruchamia tylko superuser', async () => {
  await setup()
  const asAdmin = await api('POST', '/api/ordynariat/retention/run?execute=1', adminA.token)
  assert.equal(asAdmin.status, 403)
  const asSuper = await api('POST', '/api/ordynariat/retention/run?execute=1', su)
  assert.equal(asSuper.status, 200, JSON.stringify(asSuper.body))
  assert.ok(asSuper.body.reportId)
})

test('#push subskrypcja nie może wskazywać obcej pielgrzymki', async () => {
  await setup()
  const foreign = await api('POST', '/api/collections/push_subscriptions/records', userA.token, {
    user: userA.id,
    pilgrimage: pgB.id,
    endpoint: `https://push.example.org/sub/${uid()}`,
    p256dh: 'p256dh-test',
    auth: 'auth-test',
  })
  assert.ok([400, 403, 404].includes(foreign.status), `obca pielgrzymka: ${foreign.status}`)

  const own = await api('POST', '/api/collections/push_subscriptions/records', userA.token, {
    user: userA.id,
    pilgrimage: pgA.id,
    endpoint: `https://push.example.org/sub/${uid()}`,
    p256dh: 'p256dh-test',
    auth: 'auth-test',
  })
  assert.equal(own.status, 200, JSON.stringify(own.body))
})

test('#ical link tylko dla własnej pielgrzymki i z appURL', async () => {
  await setup()
  const foreign = await api('GET', `/api/ordynariat/ical/link/${pgB.id}`, userA.token)
  assert.ok([403, 404].includes(foreign.status), `obca pielgrzymka: ${foreign.status}`)

  const settings = await api('GET', '/api/settings', su)
  assert.equal(settings.status, 200)
  const appUrl = String(settings.body?.meta?.appURL || '').replace(/\/+$/, '')

  const own = await api('GET', `/api/ordynariat/ical/link/${pgA.id}`, userA.token)
  assert.equal(own.status, 200, JSON.stringify(own.body))
  assert.ok(String(own.body.url).includes('/feed.ics'))
  if (appUrl) assert.ok(own.body.url.startsWith(appUrl), `adres nie z appURL: ${own.body.url}`)
})

test('#log-export nie zapisuje wpisu dla obcej pielgrzymki', async () => {
  await setup()
  const foreign = await api(
    'GET',
    `/api/ordynariat/log-export?action=export_consents&pilgrimage=${pgB.id}&count=3`,
    adminA.token,
  )
  assert.equal(foreign.status, 403)
  const own = await api(
    'GET',
    `/api/ordynariat/log-export?action=export_consents&pilgrimage=${pgA.id}&count=3`,
    adminA.token,
  )
  assert.equal(own.status, 200)
})

test('feedback ma limit zgłoszeń na adres IP', async () => {
  await setup()
  for (let i = 0; i < 20; i += 1) {
    const created = await api('POST', '/api/collections/feedback/records', '', {
      source: 'song_report',
      category: 'song_report',
      message: `test ${i}`,
    })
    assert.equal(created.status, 200, `zgłoszenie ${i}: ${created.status}`)
  }
  const blocked = await api('POST', '/api/collections/feedback/records', '', {
    source: 'song_report',
    category: 'song_report',
    message: 'test 21',
  })
  assert.equal(blocked.status, 429)
})

test('push nie kolejkuje wydarzenia z nieopublikowanego dnia', async () => {
  await setup()
  const day = await api('POST', '/api/collections/plan_days/records', su, {
    pilgrimage: pgA.id,
    date: '2027-08-15 06:00:00.000Z',
    day_number: 2,
    is_published: false,
  })
  assert.equal(day.status, 200, JSON.stringify(day.body))
  const before = await api('GET', '/api/collections/push_outbox/records?perPage=200', su)
  assert.equal(before.status, 200)
  const event = await api('POST', '/api/collections/events/records', su, {
    pilgrimage: pgA.id,
    day: day.body.id,
    slug: `ev-${uid()}`,
    title: 'Wydarzenie w szkicu dnia',
    type: 'mass',
    starts_at: '2027-08-15 08:00:00.000Z',
  })
  assert.equal(event.status, 200, JSON.stringify(event.body))
  const after = await api('GET', '/api/collections/push_outbox/records?perPage=200', su)
  assert.equal(after.status, 200)
  assert.equal(after.body.totalItems, before.body.totalItems)
})

test('wnioski RODO mają limit 10 na dobę na konto', async () => {
  await setup()
  const user = await createUserViaSuperuser(su)
  for (let i = 0; i < 10; i += 1) {
    const created = await api('POST', '/api/ordynariat/gdpr/request', user.token, {
      kind: 'access',
      notes: `wniosek ${i}`,
    })
    assert.equal(created.status, 200, `wniosek ${i}: ${JSON.stringify(created.body)}`)
  }
  const blocked = await api('POST', '/api/ordynariat/gdpr/request', user.token, {
    kind: 'access',
    notes: 'wniosek 11',
  })
  assert.equal(blocked.status, 429)
})

test('#OTP blokuje kolejne próby po pięciu błędnych kodach dla tego samego otpId', async () => {
  await setup()
  const email = `lock-${uid()}@example.com`
  const requested = await api('POST', '/api/collections/users/request-otp', '', { email })
  assert.equal(requested.status, 200)
  const otpId = requested.body.otpId
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await api('POST', '/api/collections/users/auth-with-otp', '', {
      otpId,
      password: '000000',
    })
    assert.ok([400, 429].includes(failed.status), `próba ${attempt}: ${failed.status}`)
  }
  const blocked = await api('POST', '/api/collections/users/auth-with-otp', '', {
    otpId,
    password: '000000',
  })
  assert.equal(blocked.status, 429)
})

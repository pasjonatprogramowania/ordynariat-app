// Testy negatywne audytu API (S-02..S-06):
// - brak publicznej rejestracji i pól ustawianych przez atakującego,
// - walidacja serwerowa `file_url` i `map_points.icon`,
// - szkice dokumentów niewidoczne dla pielgrzyma,
// - RODO/security events/raporty retencji tylko w zakresie pielgrzymki
//   albo dla superadministratora,
// - brak self-delete i blokada usunięcia ostatniego superadministratora.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8110,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1042',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
    APP_ENV: 'test',
  },
})
after(() => cleanup())
const sink = await startSink(1042)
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

async function createAccount(su, overrides = {}) {
  const email = `sec-${uid()}@example.com`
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
let adminA
let userA
let userB
let appSuper

async function setup() {
  if (su) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su, { name: 'Audyt A' })
  pgB = await makePilgrimageApi(base, su, { name: 'Audyt B' })
  adminA = await createAccount(su, { role: 'admin', assigned_pilgrimage: pgA.id })
  userA = await createAccount(su, { assigned_pilgrimage: pgA.id })
  userB = await createAccount(su, { assigned_pilgrimage: pgB.id })
  appSuper = await createAccount(su, {
    role: 'admin',
    assigned_pilgrimage: '',
    is_superadmin: true,
  })
}

const documentPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  name: `Dokument ${uid()}`,
  description: 'test',
  file_url: '/documents/test.pdf',
  is_published: true,
  ...extra,
})

const mapPointPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  name: `Punkt ${uid()}`,
  lat: 52.1,
  lng: 21.1,
  category: 'miasto',
  is_published: true,
  ...extra,
})

test('S-02: anonim nie tworzy konta i nie rozróżnia nowego adresu od istniejącego', async () => {
  await setup()
  const freshEmail = `anon-${uid()}@example.com`
  const fresh = await api('POST', '/api/collections/users/records', '', {
    email: freshEmail,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
    consent_marketing: true,
    emailVisibility: true,
  })
  const existing = await api('POST', '/api/collections/users/records', '', {
    email: userA.email,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  for (const result of [fresh, existing]) {
    // Odmowa reguły create (wyrażenie, nie null): PB zwraca 400 z pustym data,
    // nie 403 (403 dotyczy wyłącznie reguły null dla superusera).
    assert.ok([400, 403, 404].includes(result.status), `publiczny POST: ${result.status}`)
    assert.ok(!result.body?.id, 'odpowiedź nie może ujawniać rekordu konta')
  }
  assert.equal(fresh.status, existing.status, 'status zdradza istnienie konta')
  const stored = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`email='${freshEmail}'`)}`,
    su,
  )
  assert.equal(stored.status, 200)
  assert.equal(stored.body.totalItems, 0, 'konto powstało mimo zamkniętej rejestracji')
})

test('S-02: konto z OTP ma puste pola profilu i wyłączoną zgodę marketingową', async () => {
  await setup()
  const email = `otp-${uid()}@example.com`
  await loginAs(base, email)
  const stored = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`,
    su,
  )
  assert.equal(stored.status, 200)
  assert.equal(stored.body.totalItems, 1)
  const account = stored.body.items[0]
  assert.equal(account.name, '')
  assert.equal(account.phone, '')
  assert.equal(account.consent_marketing, false)
  // ADR-0046: e-mail jest widoczny w panelach; widoczność ograniczają
  // reguły list/view (właściciel, superadmin, admin pielgrzymki).
  assert.equal(account.emailVisibility, true)
  assert.equal(account.role, 'user')
  assert.equal(account.verified, true)
})

test('ADR-0046: administrator widzi e-mail personelu i uczestnika w swoim zakresie', async () => {
  await setup()
  const staff = await createAccount(su, { role: 'opiekun', assigned_pilgrimage: pgA.id })
  const staffRows = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`id='${staff.id}'`)}`,
    adminA.token,
  )
  assert.equal(staffRows.status, 200)
  assert.equal(staffRows.body.items[0]?.email, staff.email)
  // Panel Uczestnicy szuka istniejącego konta po e-mailu - rola `user`
  // musi pozostać czytelna (wykluczenie uczestników jest filtrem widoku).
  const participantRows = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`id='${userA.id}'`)}`,
    adminA.token,
  )
  assert.equal(participantRows.status, 200)
  assert.equal(participantRows.body.items[0]?.email, userA.email)
})

test('S-03: API odrzuca javascript:, data:, file:, intent: i // w file_url', async () => {
  await setup()
  for (const value of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'intent://evil#Intent;scheme=https;end',
    '//evil.example.org/x.pdf',
    '/\\evil.example.org/x.pdf',
  ]) {
    const created = await api(
      'POST',
      '/api/collections/pilgrimage_documents/records',
      adminA.token,
      documentPayload(pgA.id, { file_url: value }),
    )
    assert.equal(created.status, 400, `file_url ${value}: ${JSON.stringify(created.body)}`)
  }

  for (const value of ['https://example.org/doc.pdf', 'http://example.org/doc.pdf', '/documents/doc.pdf']) {
    const created = await api(
      'POST',
      '/api/collections/pilgrimage_documents/records',
      adminA.token,
      documentPayload(pgA.id, { file_url: value }),
    )
    assert.equal(created.status, 200, `file_url ${value}: ${JSON.stringify(created.body)}`)
  }
})

test('S-03: API odrzuca HTML w map_points.icon i zachowuje nazwy MDI oraz emoji', async () => {
  await setup()
  for (const value of [
    'mdi-"><img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    'mdi-x onmouseover=alert(1)',
  ]) {
    const created = await api(
      'POST',
      '/api/collections/map_points/records',
      adminA.token,
      mapPointPayload(pgA.id, { icon: value }),
    )
    assert.equal(created.status, 400, `icon ${value}: ${JSON.stringify(created.body)}`)
  }

  for (const value of ['mdi-church', '⛪']) {
    const created = await api(
      'POST',
      '/api/collections/map_points/records',
      adminA.token,
      mapPointPayload(pgA.id, { icon: value }),
    )
    assert.equal(created.status, 200, `icon ${value}: ${JSON.stringify(created.body)}`)
  }
})

test('S-04: pielgrzym nie widzi szkicu dokumentu, admin pielgrzymki widzi', async () => {
  await setup()
  const published = await api(
    'POST',
    '/api/collections/pilgrimage_documents/records',
    su,
    documentPayload(pgA.id, { name: 'Opublikowany', is_published: true }),
  )
  const draft = await api(
    'POST',
    '/api/collections/pilgrimage_documents/records',
    su,
    documentPayload(pgA.id, { name: 'Szkic', is_published: false }),
  )
  assert.equal(published.status, 200, JSON.stringify(published.body))
  assert.equal(draft.status, 200, JSON.stringify(draft.body))

  const asUser = await api('GET', '/api/collections/pilgrimage_documents/records?perPage=100', userA.token)
  assert.equal(asUser.status, 200)
  const ids = asUser.body.items.map((row) => row.id)
  assert.ok(ids.includes(published.body.id), 'pielgrzym nie widzi opublikowanego dokumentu')
  assert.equal(ids.includes(draft.body.id), false, 'pielgrzym widzi szkic dokumentu')

  const viewDraft = await api(
    'GET',
    `/api/collections/pilgrimage_documents/records/${draft.body.id}`,
    userA.token,
  )
  assert.ok([403, 404].includes(viewDraft.status), `bezpośredni odczyt szkicu: ${viewDraft.status}`)

  const asAdmin = await api('GET', '/api/collections/pilgrimage_documents/records?perPage=100', adminA.token)
  assert.equal(asAdmin.status, 200)
  const adminIds = asAdmin.body.items.map((row) => row.id)
  assert.ok(adminIds.includes(published.body.id), 'admin nie widzi opublikowanego dokumentu')
  assert.ok(adminIds.includes(draft.body.id), 'admin nie widzi szkicu')
})

test('S-05: admin pielgrzymki A nie widzi wniosków RODO pielgrzymki B', async () => {
  await setup()
  const requestA = await api('POST', '/api/ordynariat/gdpr/request', userA.token, {
    kind: 'access',
    notes: `wniosek A ${uid()}`,
  })
  const requestB = await api('POST', '/api/ordynariat/gdpr/request', userB.token, {
    kind: 'access',
    notes: `wniosek B ${uid()}`,
  })
  assert.equal(requestA.status, 200, JSON.stringify(requestA.body))
  assert.equal(requestB.status, 200, JSON.stringify(requestB.body))

  const asAdmin = await api('GET', '/api/collections/data_requests/records?perPage=100', adminA.token)
  assert.equal(asAdmin.status, 200)
  const adminIds = asAdmin.body.items.map((row) => row.id)
  assert.ok(adminIds.includes(requestA.body.id), 'admin A nie widzi wniosku A')
  assert.equal(adminIds.includes(requestB.body.id), false, 'admin A widzi wniosek B')

  const viewForeign = await api(
    'GET',
    `/api/collections/data_requests/records/${requestB.body.id}`,
    adminA.token,
  )
  assert.ok([403, 404].includes(viewForeign.status), `odczyt wniosku B: ${viewForeign.status}`)
  const updateForeign = await api(
    'PATCH',
    `/api/collections/data_requests/records/${requestB.body.id}`,
    adminA.token,
    { status: 'done' },
  )
  assert.ok([403, 404].includes(updateForeign.status), `edycja wniosku B: ${updateForeign.status}`)

  const own = await api('GET', `/api/collections/data_requests/records/${requestA.body.id}`, userA.token)
  assert.equal(own.status, 200, JSON.stringify(own.body))
  const foreign = await api('GET', `/api/collections/data_requests/records/${requestB.body.id}`, userA.token)
  assert.ok([403, 404].includes(foreign.status), `user A odczytuje wniosek B: ${foreign.status}`)

  const asSuper = await api('GET', '/api/collections/data_requests/records?perPage=100', appSuper.token)
  assert.equal(asSuper.status, 200)
  const superIds = asSuper.body.items.map((row) => row.id)
  assert.ok(superIds.includes(requestA.body.id))
  assert.ok(superIds.includes(requestB.body.id))
})

test('S-05: security_events i retention_reports są tylko dla superadministratora', async () => {
  await setup()
  const event = await api('POST', '/api/collections/security_events/records', su, {
    type: 'incident',
    occurred_at: new Date().toISOString(),
    details: `test ${uid()}`,
  })
  const report = await api('POST', '/api/collections/retention_reports/records', su, {
    scope_hash: `scope-${uid()}`,
    planned_for: new Date().toISOString(),
    scope_json: { scope: 'test' },
    status: 'planned',
  })
  assert.equal(event.status, 200, JSON.stringify(event.body))
  assert.equal(report.status, 200, JSON.stringify(report.body))

  for (const [collection, id] of [
    ['security_events', event.body.id],
    ['retention_reports', report.body.id],
  ]) {
    const asAdmin = await api('GET', `/api/collections/${collection}/records?perPage=100`, adminA.token)
    assert.equal(asAdmin.status, 200)
    assert.equal(
      asAdmin.body.items.some((row) => row.id === id),
      false,
      `admin A widzi ${collection}`,
    )
    const view = await api(`GET`, `/api/collections/${collection}/records/${id}`, adminA.token)
    assert.ok([403, 404].includes(view.status), `admin A odczytuje ${collection}: ${view.status}`)
    const asSuper = await api(`GET`, `/api/collections/${collection}/records?perPage=100`, appSuper.token)
    assert.equal(asSuper.status, 200)
    assert.ok(
      asSuper.body.items.some((row) => row.id === id),
      `superadministrator nie widzi ${collection}`,
    )
  }
})

test('S-06: zwykły użytkownik nie usuwa konta przez DELETE', async () => {
  await setup()
  const deleted = await api('DELETE', `/api/collections/users/records/${userA.id}`, userA.token)
  assert.ok([403, 404].includes(deleted.status), `self-delete: ${deleted.status}`)
  const still = await api('GET', `/api/collections/users/records/${userA.id}`, su)
  assert.equal(still.status, 200, 'konto zniknęło mimo blokady')
})

test('S-06: ostatni superadministrator nie może zostać usunięty', async () => {
  await setup()
  const selfDelete = await api('DELETE', `/api/collections/users/records/${appSuper.id}`, appSuper.token)
  assert.equal(selfDelete.status, 403, JSON.stringify(selfDelete.body))
  const superDelete = await api('DELETE', `/api/collections/users/records/${appSuper.id}`, su)
  assert.equal(superDelete.status, 403, JSON.stringify(superDelete.body))
  const still = await api('GET', `/api/collections/users/records/${appSuper.id}`, su)
  assert.equal(still.status, 200)
})

test('S-06: proces RODO nie usuwa ostatniego superadministratora', async () => {
  await setup()
  const requested = await api('POST', '/api/ordynariat/gdpr/deletion-request', appSuper.token, {
    email: appSuper.email,
    confirmText: appSuper.email,
  })
  assert.equal(requested.status, 200, JSON.stringify(requested.body))
  const codeResponse = await fetch(
    `${base}/api/ordynariat/test/last-deletion-code?token=${encodeURIComponent(requested.body.token)}`,
  )
  assert.equal(codeResponse.status, 200)
  const { code } = await codeResponse.json()
  const confirmed = await api('POST', '/api/ordynariat/gdpr/deletion-confirm', appSuper.token, {
    token: requested.body.token,
    otpCode: code,
  })
  assert.equal(confirmed.status, 403, JSON.stringify(confirmed.body))
  assert.equal(confirmed.body.code, 'last_superadmin')
  const still = await api('GET', `/api/collections/users/records/${appSuper.id}`, su)
  assert.equal(still.status, 200)
})

test('S-06: superadministrator usuwa zwykłe konto, log nie zawiera PII', async () => {
  await setup()
  const target = await createAccount(su, { assigned_pilgrimage: pgA.id })
  const deleted = await api('DELETE', `/api/collections/users/records/${target.id}`, appSuper.token)
  assert.equal(deleted.status, 204, JSON.stringify(deleted.body))

  const logs = await api(
    'GET',
    `/api/collections/access_logs/records?filter=${encodeURIComponent("action='delete_user'")}&perPage=100`,
    su,
  )
  assert.equal(logs.status, 200)
  const entry = logs.body.items.find((row) => row.user === appSuper.id)
  assert.ok(entry, `brak wpisu delete_user: ${JSON.stringify(logs.body.items)}`)
  assert.equal(JSON.stringify(entry).includes(target.email), false, 'log zawiera adres e-mail')
  assert.equal(JSON.stringify(entry).includes('Testowe-haslo'), false, 'log zawiera hasło')
})

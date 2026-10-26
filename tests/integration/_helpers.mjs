// Wspólny helper testów integracyjnych E1 (B-02..B-05).
// Serwer: PB_TEST_URL (domyślnie http://127.0.0.1:8090).
// Auth superusera: PB_ADMIN_EMAIL / PB_ADMIN_PASSWORD.
// Gdy serwer nie odpowiada, testy oznaczają się jako POMINIĘTE (skip), nie przechodzą na sucho.
export const BASE = process.env.PB_TEST_URL || 'http://127.0.0.1:8090'

export async function serverUp() {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) })
    return r.status === 200
  } catch {
    return false
  }
}

let cachedAdminToken = null
export async function adminToken() {
  if (cachedAdminToken) return cachedAdminToken
  // PocketBase limituje auth per IP (2/3 s). Testy w jednym pliku wołają ten
  // helper wielokrotnie, więc przy 429 czekamy na koniec okna zamiast padać.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const r = await fetch(`${BASE}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identity: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
        password: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
      }),
    })
    if (r.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 600))
      continue
    }
    if (!r.ok) throw new Error(`auth superusera: ${r.status}`)
    const body = await r.json()
    cachedAdminToken = body.token
    return body.token
  }
  throw new Error('auth superusera: 429 (limit IP nie ustąpił po 10 próbach)')
}
export function authHeaders(token) {
  return { 'Content-Type': 'application/json', Authorization: token }
}

export async function getCollection(name, token) {
  const r = await fetch(`${BASE}/api/collections/${name}`, {
    headers: { Authorization: token },
  })
  return { status: r.status, body: await r.json() }
}

export async function createRecord(collection, data, token) {
  const r = await fetch(`${BASE}/api/collections/${collection}/records`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(data),
  })
  let body = null
  try {
    body = await r.json()
  } catch {
    /* brak ciała */
  }
  return { status: r.status, body }
}

export function fieldNames(collectionBody) {
  return (collectionBody.fields || []).map((f) => f.name)
}

export function fieldByName(collectionBody, name) {
  return (collectionBody.fields || []).find((f) => f.name === name)
}

export function slug(suffix) {
  // Unikalny także przy równoległych procesach node --test (ten sam ms).
  return `t-${suffix}-${process.pid.toString(36)}-${Date.now().toString(36)}-${(counter++).toString(36)}`
}

// Unikalny identyfikator do e-maili, endpointów i tokenów w testach.
export function uid() {
  return `${Date.now().toString(36)}${process.pid.toString(36)}${(counter++).toString(36)}`
}
let counter = 0

// Minimalna pielgrzymka spełniająca wymagane pola (B-03).
export async function makePilgrimage(token, overrides = {}) {
  const s = slug('p')
  return createRecord(
    'pilgrimages',
    {
      name: 'Pielgrzymka testowa',
      slug: s,
      edition: 2026,
      start_date: '2026-08-15 06:00:00.000Z',
      end_date: '2026-08-20 18:00:00.000Z',
      status: 'published',
      enrollment_open: true,
      collect_pesel: false,
      retention_months: 12,
      ...overrides,
    },
    token,
  )
}

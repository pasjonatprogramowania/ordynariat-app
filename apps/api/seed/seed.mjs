// T-04: idempotentny seed z tests/fixtures/seed.fixture.json.
// Walidacja zod PRZED zapisem, upsert po kluczu naturalnym.
// Flagi: --dry-run (plan bez sieci i bez logowania), --force (nadpisz ręczne zmiany).
// Bez --force istniejący rekord jest tylko liczony jako pominięty (PATCH tylko z --force).
// Tylko stdlib Node + zod (przez fixture-schema.mjs), fetch globalny.
// Uruchomienie: npm run pb:seed (PB_URL domyślnie http://127.0.0.1:8090,
// PB_ADMIN_EMAIL / PB_ADMIN_PASSWORD ze środowiska — niewymagane przy --dry-run).
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateFixture } from './fixture-schema.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const FIXTURE_PATH = join(ROOT, 'tests', 'fixtures', 'seed.fixture.json')
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD
const DRY_RUN = process.argv.includes('--dry-run')
const FORCE = process.argv.includes('--force')

const stats = { created: {}, updated: {}, skipped: {} }
function tally(action, collection) {
  stats[action][collection] = (stats[action][collection] || 0) + 1
}

/** Cudzysłów i backslash w filtrach PocketBase. */
const esc = (value) => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")

async function api(path, method, token, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (r.status !== 200) throw new Error(`${method} ${path} → ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}

async function findFirst(collection, filter, token) {
  const r = await api(
    `/api/collections/${collection}/records?filter=${encodeURIComponent(filter)}&perPage=1`,
    'GET',
    token,
  )
  return r.items && r.items.length > 0 ? r.items[0] : null
}

// Pola dat — PocketBase zwraca je ze spacją zamiast `T`, więc porównanie
// normalizuje obie strony (tylko te pola, nie tytuły z literą T).
const DATE_FIELDS = new Set([
  'date',
  'starts_at',
  'ends_at',
  'birth_date',
  'consent_at',
  'start_date',
  'end_date',
  'enrollment_opens_at',
  'enrollment_closes_at',
])
const norm = (key, value) =>
  DATE_FIELDS.has(key) && typeof value === 'string' ? value.replace('T', ' ') : value

/** Prawda, gdy rekord w bazie ma te same wartości we WSZYSTKICH polach fikstury. */
function sameAsFixture(existing, payload) {
  return Object.entries(payload).every(
    ([key, value]) =>
      JSON.stringify(norm(key, existing[key] ?? null)) === JSON.stringify(norm(key, value ?? null)),
  )
}

// Idempotentny upsert po kluczu naturalnym. Bez --force ręczne zmiany
// w panelu nie są nadpisywane (rekord liczony jako pominięty).
async function upsert(collection, filter, data, token) {
  const existing = await findFirst(collection, filter, token)
  if (!existing) {
    await api(`/api/collections/${collection}/records`, 'POST', token, data)
    tally('created', collection)
    return 'created'
  }
  if (sameAsFixture(existing, data)) {
    tally('skipped', collection)
    return 'skipped'
  }
  if (!FORCE) {
    tally('skipped', collection)
    return 'skipped'
  }
  await api(`/api/collections/${collection}/records/${existing.id}`, 'PATCH', token, data)
  tally('updated', collection)
  return 'updated'
}

function loadFixture() {
  let raw
  try {
    raw = readFileSync(FIXTURE_PATH, 'utf8')
  } catch {
    console.error(`BŁĄD: brak fikstury ${FIXTURE_PATH}.`)
    process.exit(1)
  }
  try {
    return validateFixture(JSON.parse(raw))
  } catch (err) {
    console.error(`BŁĄD: ${err.message}`)
    process.exit(1)
  }
}

/** Czytelny plan seeda: kolekcja, liczba, klucze naturalne. */
function printPlan(fixture) {
  console.log('DRY-RUN: walidacja OK, brak zapisu (flaga --dry-run).')
  const keyOf = {
    pilgrimages: (e) => e.slug,
    groups: (e) => `${e.pilgrimage} / ${e.name}`,
    participants: (e) => `${e.pilgrimage} / ${e.email}`,
    songs: (e) => `${e.pilgrimage} / ${e.slug}`,
    prayers: (e) => `${e.pilgrimage} / ${e.slug}`,
    plan_days: (e) => `${e.pilgrimage} / dzień ${e.day_number}`,
    events: (e) => `${e.pilgrimage} / ${e.slug}`,
    map_points: (e) => `${e.pilgrimage} / ${e.name}`,
  }
  for (const [collection, entries] of Object.entries(fixture)) {
    const keys = entries.map(keyOf[collection]).join(', ')
    console.log(` - ${collection}: ${entries.length} [${keys}]`)
  }
}

async function superToken() {
  // B-02: serwer limituje auth per IP (`*:auth` 2/3 s) — przy 429 czekamy
  // na koniec okna zamiast przerywać (np. serie wywołań w CI).
  let auth
  for (let i = 0; i < 8; i++) {
    try {
      auth = await api('/api/collections/_superusers/auth-with-password', 'POST', null, {
        identity: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
      })
      break
    } catch (err) {
      if (!String(err.message).includes('→ 429') || i === 7) throw err
      await new Promise((res) => setTimeout(res, 600))
    }
  }
  return auth.token
}

async function main() {
  const fixture = loadFixture()
  if (DRY_RUN) {
    printPlan(fixture)
    return
  }
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error('BŁĄD: ustaw PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD (bez sekretów w komunikacie).')
    process.exit(1)
  }
  let token
  try {
    token = await superToken()
  } catch {
    console.error('BŁĄD: logowanie superusera nieudane (serwer działa? dane poprawne?).')
    process.exit(1)
  }

  const omit = (obj, ...keys) =>
    Object.fromEntries(Object.entries(obj).filter(([key]) => !keys.includes(key)))

  const pgBySlug = {}
  for (const p of fixture.pilgrimages) {
    const { slug, ...rest } = p
    await upsert('pilgrimages', `slug = '${esc(slug)}'`, { slug, ...rest }, token)
    pgBySlug[slug] = (await findFirst('pilgrimages', `slug = '${esc(slug)}'`, token)).id
  }

  const groupByKey = {}
  for (const g of fixture.groups) {
    const pgId = pgBySlug[g.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${g.pilgrimage}`)
    const rest = omit(g, 'pilgrimage')
    await upsert(
      'groups',
      `pilgrimage = '${pgId}' && name = '${esc(g.name)}'`,
      { pilgrimage: pgId, ...rest },
      token,
    )
    groupByKey[`${pgId}|${g.name}`] = (
      await findFirst('groups', `pilgrimage = '${pgId}' && name = '${esc(g.name)}'`, token)
    ).id
  }

  for (const entry of fixture.participants) {
    const pgId = pgBySlug[entry.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${entry.pilgrimage}`)
    const rest = omit(entry, 'pilgrimage', 'group')
    const payload = { pilgrimage: pgId, ...rest }
    if (entry.group) {
      const groupId = groupByKey[`${pgId}|${entry.group}`]
      if (!groupId) throw new Error(`nieznana grupa w fiksturze: ${entry.group}`)
      payload.group = groupId
    }
    await upsert('participants', `pilgrimage = '${pgId}' && email = '${esc(entry.email)}'`, payload, token)
  }

  for (const entry of fixture.songs) {
    const pgId = pgBySlug[entry.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${entry.pilgrimage}`)
    const rest = omit(entry, 'pilgrimage')
    await upsert(
      'songs',
      `pilgrimage = '${pgId}' && slug = '${esc(entry.slug)}'`,
      { pilgrimage: pgId, ...rest },
      token,
    )
  }

  for (const entry of fixture.prayers) {
    const pgId = pgBySlug[entry.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${entry.pilgrimage}`)
    const rest = omit(entry, 'pilgrimage')
    await upsert(
      'prayers',
      `pilgrimage = '${pgId}' && slug = '${esc(entry.slug)}'`,
      { pilgrimage: pgId, ...rest },
      token,
    )
  }

  const dayByKey = {}
  for (const entry of fixture.plan_days) {
    const pgId = pgBySlug[entry.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${entry.pilgrimage}`)
    const rest = omit(entry, 'pilgrimage')
    await upsert(
      'plan_days',
      `pilgrimage = '${pgId}' && day_number = ${entry.day_number}`,
      { pilgrimage: pgId, ...rest },
      token,
    )
    dayByKey[`${pgId}|${entry.day_number}`] = (
      await findFirst('plan_days', `pilgrimage = '${pgId}' && day_number = ${entry.day_number}`, token)
    ).id
  }

  for (const entry of fixture.events) {
    const pgId = pgBySlug[entry.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${entry.pilgrimage}`)
    const dayId = dayByKey[`${pgId}|${entry.day_number}`]
    if (!dayId) throw new Error(`nieznany dzień w fiksturze: ${entry.day_number}`)
    const rest = omit(entry, 'pilgrimage', 'day_number')
    await upsert(
      'events',
      `pilgrimage = '${pgId}' && slug = '${esc(entry.slug)}'`,
      { pilgrimage: pgId, day: dayId, ...rest },
      token,
    )
  }

  for (const entry of fixture.map_points) {
    const pgId = pgBySlug[entry.pilgrimage]
    if (!pgId) throw new Error(`nieznana pielgrzymka w fiksturze: ${entry.pilgrimage}`)
    const rest = omit(entry, 'pilgrimage')
    await upsert(
      'map_points',
      `pilgrimage = '${pgId}' && name = '${esc(entry.name)}'`,
      { pilgrimage: pgId, ...rest },
      token,
    )
  }

  const kinds = ['created', 'updated', 'skipped']
  const labels = { created: 'utworzone', updated: 'zaktualizowane', skipped: 'pominięte' }
  const names = [...new Set(kinds.flatMap((k) => Object.keys(stats[k])))].sort()
  for (const n of names) {
    console.log(`${n}: ${kinds.map((k) => `${labels[k]}=${stats[k][n] || 0}`).join(' ')}`)
  }
  console.log('OK: seed zakończony (idempotentny — ponowne uruchomienie nie duplikuje).')
}

main().catch((err) => {
  console.error(`BŁĄD seeda: ${err.message || err}`)
  process.exitCode = 1
})

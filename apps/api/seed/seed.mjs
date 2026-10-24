// B-12: idempotentny seed pielgrzymki demonstracyjnej.
// Źródło: legacy/pielgrzym-vue/src/data/*.json (prototyp).
// Mapowanie pól: apps/api/seed/README.md. Tylko stdlib Node, fetch globalny.
// Uruchomienie: npm run pb:seed (PB_URL domyślnie http://127.0.0.1:8090,
// PB_ADMIN_EMAIL / PB_ADMIN_PASSWORD ze środowiska).
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DATA = join(ROOT, 'legacy', 'pielgrzym-vue', 'src', 'data')
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD

const stats = { created: {}, updated: {} }
function tally(action, collection) {
  stats[action][collection] = (stats[action][collection] || 0) + 1
}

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

// Idempotentny upsert po kluczu naturalnym (filtr PB). Zwraca 'created' | 'updated'.
async function upsert(collection, filter, data, token) {
  const existing = await findFirst(collection, filter, token)
  if (existing) {
    await api(`/api/collections/${collection}/records/${existing.id}`, 'PATCH', token, data)
    tally('updated', collection)
    return 'updated'
  }
  await api(`/api/collections/${collection}/records`, 'POST', token, data)
  tally('created', collection)
  return 'created'
}

const MONTHS = {
  stycznia: 0,
  lutego: 1,
  marca: 2,
  kwietnia: 3,
  maja: 4,
  czerwca: 5,
  lipca: 6,
  sierpnia: 7,
  września: 8,
  października: 9,
  listopada: 10,
  grudnia: 11,
}

function parseDay(label, year) {
  const m = /Dzień\s+(\d+)\s*:\s*(\d+)\s*([a-ząćęłńóśźż]+)/i.exec(label || '')
  if (!m) return { day_number: 1, date: `${year}-08-15` }
  const month = MONTHS[m[3].toLowerCase()] ?? 7
  const dd = String(Number(m[2])).padStart(2, '0')
  const mm = String(month + 1).padStart(2, '0')
  return { day_number: Number(m[1]), date: `${year}-${mm}-${dd}` }
}

// "06:00" czasu polskiego (CEST, UTC+2 w sierpniu) → znacznik UTC.
function plTimeToISO(dateYmd, hm) {
  return new Date(`${dateYmd}T${hm}:00+02:00`).toISOString()
}

function eventType(title) {
  const t = (title || '').toLowerCase()
  if (t.includes('msza')) return 'mass'
  if (t.includes('modlitw') || t.includes('apel') || t.includes('pobudka')) return 'prayer'
  if (t.includes('śniad') || t.includes('obiad') || t.includes('kolac') || t.includes('posił')) return 'meal'
  if (t.includes('odpoczy')) return 'rest'
  if (t.includes('wymarsz') || t.includes('autokar') || t.includes('przejazd')) return 'transport'
  if (t.includes('wyjazd') || t.includes('powrót')) return 'departure'
  return 'other'
}

const load = (name) => JSON.parse(readFileSync(join(DATA, name), 'utf8'))

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error('BŁĄD: ustaw PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD (bez sekretów w komunikacie).')
    process.exit(1)
  }
  let token
  try {
    // B-02: serwer limituje auth per IP (`*:auth` 2/3 s) — przy 429 czekamy
    // na koniec okna zamiast przerywać (np. serie wywołań w CI).
    let a
    for (let i = 0; i < 8; i++) {
      try {
        a = await api('/api/collections/_superusers/auth-with-password', 'POST', null, {
          identity: ADMIN_EMAIL,
          password: ADMIN_PASSWORD,
        })
        break
      } catch (err) {
        if (!String(err.message).includes('→ 429') || i === 7) throw err
        await new Promise((res) => setTimeout(res, 600))
      }
    }
    token = a.token
  } catch {
    console.error('BŁĄD: logowanie superusera nieudane (serwer działa? dane poprawne?).')
    process.exit(1)
  }

  const pg = {
    name: 'Pielgrzymka Demonstracyjna 2026',
    slug: 'pielgrzymka-demo-2026',
    edition: 2026,
    start_date: '2026-08-15 06:00:00.000Z',
    end_date: '2026-08-17 18:00:00.000Z',
    status: 'published',
    enrollment_open: true,
    capacity: 100,
    collect_pesel: false,
    retention_months: 12,
    contact_email: 'organizator@example.com',
    contact_phone: '+48 000 000 000',
  }
  await upsert('pilgrimages', "slug = 'pielgrzymka-demo-2026'", pg, token)
  const pgRec = await findFirst('pilgrimages', "slug = 'pielgrzymka-demo-2026'", token)

  for (const [i, name] of ['Grupa św. Krzysztofa', 'Grupa Matki Bożej', 'Grupa organizacyjna'].entries()) {
    await upsert(
      'groups',
      `pilgrimage = '${pgRec.id}' && name = '${name}'`,
      { pilgrimage: pgRec.id, name, sort_order: i, capacity: 30 },
      token,
    )
  }

  const songs = load('songs.json')
  for (const [i, s] of songs.entries()) {
    await upsert(
      'songs',
      `pilgrimage = '${pgRec.id}' && slug = '${s.id}'`,
      {
        pilgrimage: pgRec.id,
        slug: s.id,
        title: s.title,
        category: s.category || '',
        author: s.author || '',
        lines: s.lines || [],
        is_published: true,
        sort_order: i,
      },
      token,
    )
  }

  const prayers = load('prayers.json')
  for (const [i, p] of prayers.entries()) {
    await upsert(
      'prayers',
      `pilgrimage = '${pgRec.id}' && slug = '${p.id}'`,
      {
        pilgrimage: pgRec.id,
        slug: p.id,
        title: p.title,
        subtitle: p.sub || '',
        body: p.text || '',
        is_published: true,
        sort_order: i,
      },
      token,
    )
  }

  const plan = load('plan.json')
  for (const day of plan) {
    const { day_number, date } = parseDay(day.day, 2026)
    await upsert(
      'plan_days',
      `pilgrimage = '${pgRec.id}' && day_number = ${day_number}`,
      {
        pilgrimage: pgRec.id,
        day_number,
        date: `${date} 00:00:00.000Z`,
        title: day.day,
        route: day.route || '',
        is_published: true,
      },
      token,
    )
    const dayRec = await findFirst(
      'plan_days',
      `pilgrimage = '${pgRec.id}' && day_number = ${day_number}`,
      token,
    )
    for (const [i, ev] of (day.events || []).entries()) {
      const c = ev.contact || {}
      await upsert(
        'events',
        `pilgrimage = '${pgRec.id}' && slug = '${ev.id}'`,
        {
          pilgrimage: pgRec.id,
          day: dayRec.id,
          slug: ev.id,
          title: ev.title,
          type: eventType(ev.title),
          starts_at: plTimeToISO(date, ev.time),
          ends_at: plTimeToISO(date, ev.end),
          place_name: ev.place || '',
          address: ev.address || '',
          lat: typeof ev.lat === 'number' ? ev.lat : null,
          lng: typeof ev.lng === 'number' ? ev.lng : null,
          description: ev.desc || '',
          contact_name: c.name || '',
          contact_role: c.role || '',
          contact_phone: c.phone || '',
          sort_order: i,
        },
        token,
      )
    }
  }

  const places = load('places.json')
  for (const pl of places) {
    const km = parseFloat(String(pl.dist || '').replace(',', '.'))
    await upsert(
      'map_points',
      `pilgrimage = '${pgRec.id}' && name = '${String(pl.title).replace(/'/g, "\\'")}'`,
      {
        pilgrimage: pgRec.id,
        name: pl.title,
        description: pl.desc || '',
        lat: pl.lat,
        lng: pl.lng,
        distance_km: isNaN(km) ? null : km,
        is_published: true,
      },
      token,
    )
  }

  const c = stats.created
  const u = stats.updated
  const names = [...new Set([...Object.keys(c), ...Object.keys(u)])].sort()
  for (const n of names) console.log(`${n}: utworzone=${c[n] || 0} zaktualizowane=${u[n] || 0}`)
  console.log('OK: seed zakończony (idempotentny — ponowne uruchomienie nie duplikuje).')
}

main().catch((err) => {
  console.error(`BŁĄD seeda: ${err.message || err}`)
  process.exit(1)
})

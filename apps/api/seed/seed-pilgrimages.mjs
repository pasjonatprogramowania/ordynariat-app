// Seed pielgrzymek z `seed/data/pilgrimages.mjs`: Lourdes 2026, Rzym 2025
// i syntetyczna Jasna Góra 2026.
//
// Uruchomienie: PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node apps/api/seed/seed-pilgrimages.mjs
// (albo npm run pb:seed:pilgrimages). Idempotentny - klucze naturalne:
// pielgrzymka po `slug`, dzień po `(pilgrimage, day_number)`, wydarzenie po
// `(pilgrimage, slug)`, punkt mapy po `(pilgrimage, name)`.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PILGRIMAGES } from './data/pilgrimages.mjs'

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data')

const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD

const stats = { created: {}, updated: {} }
const tally = (action, collection) => {
  stats[action][collection] = (stats[action][collection] || 0) + 1
}

async function api(path, method, token, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (r.status !== 200) {
    throw new Error(`${method} ${path} -> ${r.status}: ${(await r.text()).slice(0, 200)}`)
  }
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

const quote = (value) => `'${String(value).replace(/'/g, "\\'")}'`

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80)

/** ISO z `T`/`Z` -> format daty PocketBase. */
const pbDate = (iso) => iso.replace('T', ' ')
const dayDate = (date) => `${date} 00:00:00.000Z`

async function login() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error('BŁĄD: ustaw PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD (bez sekretów w komunikacie).')
    process.exit(1)
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const auth = await api('/api/collections/_superusers/auth-with-password', 'POST', null, {
        identity: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
      })
      return auth.token
    } catch (err) {
      if (!String(err.message).includes('-> 429') || attempt === 7) throw err
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
  }
  throw new Error('logowanie nieudane')
}

async function seedPilgrimage(token, data) {
  const pilgrimage = {
    name: data.name,
    slug: data.slug,
    edition: data.edition,
    start_date: dayDate(data.start_date),
    end_date: dayDate(data.end_date),
    status: data.status,
    enrollment_open: data.enrollment_open,
    capacity: data.capacity,
    contact_name: data.contact_name,
    contact_phone: data.contact_phone,
    contact_email: data.contact_email,
    privacy_policy_url: data.privacy_policy_url,
    collect_pesel: data.collect_pesel,
    retention_months: data.retention_months,
    description: data.description,
  }
  await upsert('pilgrimages', `slug = ${quote(data.slug)}`, pilgrimage, token)
  const record = await findFirst('pilgrimages', `slug = ${quote(data.slug)}`, token)

  for (const [index, name] of data.groups.entries()) {
    await upsert(
      'groups',
      `pilgrimage = ${quote(record.id)} && name = ${quote(name)}`,
      { pilgrimage: record.id, name, sort_order: index, capacity: 80 },
      token,
    )
  }

  for (const day of data.days) {
    await upsert(
      'plan_days',
      `pilgrimage = ${quote(record.id)} && day_number = ${day.day_number}`,
      {
        pilgrimage: record.id,
        day_number: day.day_number,
        date: dayDate(day.date),
        title: day.title,
        route: day.route,
        is_published: true,
      },
      token,
    )
    const dayRecord = await findFirst(
      'plan_days',
      `pilgrimage = ${quote(record.id)} && day_number = ${day.day_number}`,
      token,
    )

    for (const [index, event] of day.events.entries()) {
      const slug = `${day.day_number}-${index + 1}-${slugify(event.title)}`
      await upsert(
        'events',
        `pilgrimage = ${quote(record.id)} && slug = ${quote(slug)}`,
        {
          pilgrimage: record.id,
          day: dayRecord.id,
          slug,
          title: event.title,
          type: event.type,
          starts_at: pbDate(new Date(`${day.date}T${event.time}:00${data.tz_offset}`).toISOString()),
          place_name: event.place || '',
          lat: typeof event.lat === 'number' ? event.lat : null,
          lng: typeof event.lng === 'number' ? event.lng : null,
          description: event.desc || '',
          sort_order: index,
        },
        token,
      )
    }
  }

  const googlePoints =
    data.slug === 'lourdes-2026'
      ? JSON.parse(readFileSync(join(DATA_DIR, 'map-points-google.json'), 'utf8')).points
      : []

  // Punkty mapy porównujemy po nazwie w JS: nazwy zawierają apostrofy,
  // a filtr PocketBase wymaga wtedy ucieczki, która różni się między wersjami.
  const existingPoints = await api(
    `/api/collections/map_points/records?filter=${encodeURIComponent(`pilgrimage = ${quote(record.id)}`)}&perPage=500`,
    'GET',
    token,
  )
  const pointByName = new Map()
  for (const point of [...data.map_points, ...googlePoints]) pointByName.set(point.name, point)

  for (const point of pointByName.values()) {
    const payload = {
      pilgrimage: record.id,
      name: point.name,
      description: point.description || '',
      lat: point.lat,
      lng: point.lng,
      category: point.category || '',
      is_published: true,
    }
    const existing = existingPoints.items?.find((item) => item.name === point.name)
    if (existing) {
      await api(`/api/collections/map_points/records/${existing.id}`, 'PATCH', token, payload)
      tally('updated', 'map_points')
    } else {
      await api('/api/collections/map_points/records', 'POST', token, payload)
      tally('created', 'map_points')
    }
  }
}

async function main() {
  const token = await login()
  for (const pilgrimage of PILGRIMAGES) {
    console.log(`Seed: ${pilgrimage.name}`)
    await seedPilgrimage(token, pilgrimage)
  }

  const names = [...new Set([...Object.keys(stats.created), ...Object.keys(stats.updated)])].sort()
  for (const name of names) {
    console.log(`${name}: utworzone=${stats.created[name] || 0} zaktualizowane=${stats.updated[name] || 0}`)
  }
  console.log('OK: seed pielgrzymek zakończony (idempotentny).')
}

main().catch((error) => {
  console.error(`BŁĄD seeda pielgrzymek: ${error.message || error}`)
  process.exit(1)
})

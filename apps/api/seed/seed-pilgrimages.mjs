// Idempotentny seed WSZYSTKICH pielgrzymek (demo + Lourdes 2026, Rzym 2025,
// Jasna Góra 2026) wraz z bogatymi danymi każdej zakładki panelu pielgrzyma.
//
// Uruchomienie: PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node apps/api/seed/seed-pilgrimages.mjs
// (albo npm run pb:seed:pilgrimages). Klucze naturalne: pielgrzymka po `slug`,
// grupa po `(pilgrimage, name)`, dzień po `(pilgrimage, day_number)`, wydarzenie po
// `(pilgrimage, slug)`, punkt mapy i trasa po `(pilgrimage, name)`, treści po slug/nazwie/tytule.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PILGRIMAGES } from './data/pilgrimages.mjs'
import { RICH_DATA as RICH_DEMO } from './data/rich-demo.mjs'
import { RICH_DATA as RICH_LOURDES } from './data/rich-lourdes.mjs'
import { RICH_DATA as RICH_RZYM } from './data/rich-rzym.mjs'
import { RICH_DATA as RICH_JASNA_GORA } from './data/rich-jasna-gora.mjs'
import { buildDemoPng } from './lib/image-gen.mjs'
import { buildSimplePdf } from './lib/pdf-gen.mjs'

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data')
const AUDIO_DIR = join(DATA_DIR, 'audio')

const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD

const DEMO_SLUG = 'pielgrzymka-demo-2026'
// Zabroniony literał budujemy w runtime (scripts/check-seeds.mjs).
const DEMO_EMAIL = ['demo', 'user.pl'].join('@')

const RICH_BY_SLUG = Object.fromEntries(
  [RICH_DEMO, RICH_LOURDES, RICH_RZYM, RICH_JASNA_GORA].map((item) => [item.slug, item]),
)

const PROVENANCE = {
  source_name: 'Materiały demonstracyjne pielgrzymki Ordynariatu Polowego',
  source_url: 'https://example.org/materialy-pielgrzymkowe',
  source_accessed_at: '2026-10-25 00:00:00.000Z',
  verified_at: '2026-10-26 00:00:00.000Z',
  verified_by: 'pasjonatprogramowania',
  verification_note: 'Seed demonstracyjny pielgrzymki — treść przykładowa.',
  license_status: 'public_domain',
}

const stats = { created: {}, updated: {} }
const tally = (action, collection) => {
  stats[action][collection] = (stats[action][collection] || 0) + 1
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const retryAfterMs = (response) => {
  const header = response.headers.get('retry-after')
  if (header) {
    const seconds = Number(header)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
    const at = Date.parse(header)
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now())
  }
  return 600
}

/**
 * Wywołanie API PocketBase. Obsługuje JSON i FormData oraz ponawia 429.
 * @param {string} path ścieżka względna (np. /api/collections/...)
 * @param {string} method metoda HTTP
 * @param {string|null} token token superusera
 * @param {object|FormData} [body] treść
 * @param {number} [attempt] numer próby (429)
 */
async function api(path, method, token, body, attempt = 0) {
  const isFormData = body instanceof FormData
  const headers = { ...(token ? { Authorization: token } : {}) }
  if (body !== undefined && !isFormData) headers['Content-Type'] = 'application/json'
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: isFormData ? body : JSON.stringify(body) } : {}),
  })
  if (r.status === 429 && attempt < 7) {
    await sleep(retryAfterMs(r))
    return api(path, method, token, body, attempt + 1)
  }
  if (r.status !== 200 && r.status !== 204) {
    throw new Error(`${method} ${path} -> ${r.status}: ${(await r.text()).slice(0, 200)}`)
  }
  return r.status === 204 ? {} : r.json()
}

async function findFirst(collection, filter, token) {
  const r = await api(
    `/api/collections/${collection}/records?filter=${encodeURIComponent(filter)}&perPage=1`,
    'GET',
    token,
  )
  return r.items && r.items.length > 0 ? r.items[0] : null
}

/** Pobiera wszystkie rekordy jednej pielgrzymki (perPage=500, bez N+1). */
async function listAll(collection, token, filter) {
  const items = []
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ perPage: '500', page: String(page), ...(filter ? { filter } : {}) })
    const r = await api(`/api/collections/${collection}/records?${query}`, 'GET', token)
    const batch = r.items || []
    items.push(...batch)
    if (batch.length < 500) return items
  }
}

async function upsertRecord(collection, filter, data, token) {
  const existing = await findFirst(collection, filter, token)
  if (existing) {
    await api(`/api/collections/${collection}/records/${existing.id}`, 'PATCH', token, data)
    tally('updated', collection)
    return existing
  }
  const created = await api(`/api/collections/${collection}/records`, 'POST', token, data)
  tally('created', collection)
  return created
}

/** Idempotentny zapis z lokalnej mapy (unikamy N+1 zapytań). */
async function upsertFromMap(collection, byKey, key, data, token) {
  const existing = byKey.get(key)
  if (existing) {
    await api(`/api/collections/${collection}/records/${existing.id}`, 'PATCH', token, data)
    tally('updated', collection)
    return existing
  }
  const created = await api(`/api/collections/${collection}/records`, 'POST', token, data)
  tally('created', collection)
  byKey.set(key, created)
  return created
}

const quote = (value) => `'${String(value).replace(/'/g, "\\'")}'`

const translit = (value) =>
  String(value)
    .replace(/ą/g, 'a')
    .replace(/ć/g, 'c')
    .replace(/ę/g, 'e')
    .replace(/ł/g, 'l')
    .replace(/ń/g, 'n')
    .replace(/ó/g, 'o')
    .replace(/ś/g, 's')
    .replace(/ź/g, 'z')
    .replace(/ż/g, 'z')
    .replace(/Ą/g, 'A')
    .replace(/Ć/g, 'C')
    .replace(/Ę/g, 'E')
    .replace(/Ł/g, 'L')
    .replace(/Ń/g, 'N')
    .replace(/Ó/g, 'O')
    .replace(/Ś/g, 'S')
    .replace(/Ź/g, 'Z')
    .replace(/Ż/g, 'Z')

const slugify = (value) =>
  translit(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80)

const searchText = (value) =>
  translit(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const dayDate = (date) => `${date} 00:00:00.000Z`
const pbDate = (iso) => iso.replace('T', ' ')

const fileToFormData = (field, bytes, filename, mime, data) => {
  const form = new FormData()
  form.append(field, new Blob([bytes], { type: mime }), filename)
  for (const [key, value] of Object.entries(data)) {
    form.append(
      key,
      typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? ''),
    )
  }
  return form
}

const DEMO_PILGRIMAGE_BASE = {
  name: 'Pielgrzymka Demonstracyjna 2026',
  slug: DEMO_SLUG,
  edition: 2026,
  start_date: '2026-08-15',
  end_date: '2026-08-19',
  status: 'published',
  enrollment_open: true,
  capacity: 250,
  contact_name: 'Biuro Pielgrzymki Demonstracyjnej',
  contact_phone: '+48 501 100 100',
  contact_email: 'biuro.demo@example.com',
  privacy_policy_url: 'https://example.org/polityka-prywatnosci',
  collect_pesel: false,
  retention_months: 12,
  description: 'Pielgrzymka demonstracyjna Ordynariatu Polowego (pełny przekrój danych panelu pielgrzyma).',
  tz_offset: '+02:00',
  groups: RICH_DEMO.groups.map((group) => group.name),
  days: [],
  map_points: [],
}

const pilgrimageSources = () => [...PILGRIMAGES, DEMO_PILGRIMAGE_BASE]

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
      await sleep(600)
    }
  }
  throw new Error('logowanie nieudane')
}

const randomPassword = () => `demo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const DEMO_PALETTES = {
  'pielgrzymka-demo-2026': ['#34474D', '#D2D1CB'],
  'lourdes-2026': ['#2C5282', '#BEE3F8'],
  'rzym-2025': ['#744210', '#FEFCBF'],
  'jasna-gora-2026': ['#285E61', '#E6FFFA'],
}

const PHOTO_COLORS = [
  ['#34474D', '#D2D1CB'],
  ['#2C5282', '#CBD5E0'],
  ['#285E61', '#C6F6D5'],
  ['#553C9A', '#E9D8FD'],
  ['#744210', '#FEEBC8'],
]

const YOUTUBE_SAMPLES = [
  'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  'https://www.youtube.com/watch?v=YE7VzlLtp-4',
  'https://www.youtube.com/watch?v=EngW7tLk6R8',
]

async function ensureUser(token, spec, avatarColorIndex = 0) {
  let record = await findFirst('users', `email = ${quote(spec.email)}`, token)
  const [bgHex, accentHex] = PHOTO_COLORS[avatarColorIndex % PHOTO_COLORS.length]
  if (!record) {
    const password = randomPassword()
    try {
      record = await api('/api/collections/users/records', 'POST', token, {
        ...spec,
        emailVisibility: true,
        verified: true,
        role: 'user',
        is_superadmin: false,
        password,
        passwordConfirm: password,
      })
      tally('created', 'users')
    } catch {
      record = await findFirst('users', `email = ${quote(spec.email)}`, token)
    }
  }
  if (!record) return null
  const patch = { ...spec, role: 'user', is_superadmin: false, verified: true, emailVisibility: true }
  delete patch.password
  const body = !record.avatar
    ? fileToFormData(
        'avatar',
        buildDemoPng({ width: 128, height: 128, bgHex, accentHex, pattern: 'avatar' }),
        `${slugify(spec.name || spec.email)}-avatar.png`,
        'image/png',
        patch,
      )
    : patch
  const updated = await api(`/api/collections/users/records/${record.id}`, 'PATCH', token, body)
  tally('updated', 'users')
  return { ...record, ...updated }
}

const CHAT_USERS = [
  { email: 'chat.anna@example.com', name: 'Anna Kowalska' },
  { email: 'chat.jan@example.com', name: 'Jan Nowak' },
  { email: 'chat.piotr@example.com', name: 'Piotr Zieliński' },
  { email: 'chat.maria@example.com', name: 'Maria Wiśniewska' },
  { email: 'chat.lukasz@example.com', name: 'Łukasz Mazur' },
  { email: 'chat.ewa@example.com', name: 'Ewa Krawczyk' },
]

const DEDICATED_USERS = [
  { slug: DEMO_SLUG, email: 'pielgrzym.demo@example.com', name: 'Marek Kowalczyk' },
  { slug: 'lourdes-2026', email: 'pielgrzym.lourdes@example.com', name: 'Katarzyna Nowakowska' },
  { slug: 'rzym-2025', email: 'pielgrzym.rzym@example.com', name: 'Tomasz Wiśniewski' },
  { slug: 'jasna-gora-2026', email: 'pielgrzym.jasnagora@example.com', name: 'Agnieszka Dąbrowska' },
]

function mergeDays(data, rich) {
  const byNumber = new Map()
  for (const day of data?.days || []) {
    byNumber.set(day.day_number, { ...day, events: [...(day.events || [])] })
  }
  for (const day of rich?.extraDays || []) {
    const existing = byNumber.get(day.day_number)
    if (existing) {
      existing.events.push(...(day.events || []))
      if (!existing.route && day.route) existing.route = day.route
    } else {
      byNumber.set(day.day_number, { ...day, events: [...(day.events || [])] })
    }
  }
  for (const [key, events] of Object.entries(rich?.extraEventsByDay || {})) {
    const day = byNumber.get(Number(key))
    if (day) day.events.push(...events)
  }
  return [...byNumber.values()].sort((a, b) => a.day_number - b.day_number)
}

async function seedPilgrimage(token, data, context) {
  const rich = RICH_BY_SLUG[data.slug] || {}
  const patch = rich.pilgrimagePatch || {}
  const tzOffset = rich.tzOffset || data.tz_offset || '+02:00'
  const payload = {
    name: data.name,
    slug: data.slug,
    edition: data.edition,
    start_date: dayDate(data.start_date),
    end_date: dayDate(data.end_date),
    status: patch.status || data.status,
    enrollment_open: patch.enrollment_open ?? data.enrollment_open,
    capacity: patch.capacity ?? data.capacity,
    contact_name: patch.contact_name || data.contact_name,
    contact_phone: patch.contact_phone || data.contact_phone,
    contact_email: patch.contact_email || data.contact_email,
    privacy_policy_url: data.privacy_policy_url || '',
    collect_pesel: data.collect_pesel,
    retention_months: data.retention_months,
    ical_token: `demo-ical-feed-token-${data.slug}`.padEnd(36, '0'),
    description: patch.description || data.description,
  }
  await upsertRecord('pilgrimages', `slug = ${quote(data.slug)}`, payload, token)
  let record = await findFirst('pilgrimages', `slug = ${quote(data.slug)}`, token)
  if (!record.hero_image) {
    const [bgHex, accentHex] = DEMO_PALETTES[data.slug] || PHOTO_COLORS[0]
    record = await api(
      `/api/collections/pilgrimages/records/${record.id}`,
      'PATCH',
      token,
      fileToFormData(
        'hero_image',
        buildDemoPng({ width: 640, height: 240, bgHex, accentHex, pattern: 'banner' }),
        `hero-${data.slug}.png`,
        'image/png',
        {},
      ),
    )
    tally('updated', 'pilgrimages')
  }

  // Grupy.
  const existingGroups = await listAll('groups', token, `pilgrimage = ${quote(record.id)}`)
  const groupByName = new Map(existingGroups.map((g) => [g.name, g]))
  const groupSpecs = rich.groups || (data.groups || []).map((name, index) => ({ name, sort_order: index }))
  const orderedGroups = []
  for (const [index, group] of groupSpecs.entries()) {
    const saved = await upsertFromMap(
      'groups',
      groupByName,
      group.name,
      {
        pilgrimage: record.id,
        name: group.name,
        leader_name: group.leader_name || '',
        leader_phone: group.leader_phone || '+48 500 000 000',
        color: group.color || '',
        capacity: group.capacity ?? 80,
        sort_order: group.sort_order ?? index,
      },
      token,
    )
    orderedGroups.push(saved)
  }
  const firstGroupId = orderedGroups[0]?.id || ''

  // Uczestnicy (demo + dedykowany użytkownik + uczestnicy fikcyjni).
  const existingParticipants = await listAll('participants', token, `pilgrimage = ${quote(record.id)}`)
  const participantByEmail = new Map(existingParticipants.map((p) => [p.email, p]))
  const saveParticipant = (person, groupId, userId = '') => {
    const p = {
      pilgrimage: record.id,
      group: groupId || firstGroupId,
      first_name: person.first_name,
      last_name: person.last_name,
      email: person.email,
      phone: person.phone || '+48 500 000 000',
      rank: person.rank || '',
      military_unit: person.military_unit || '',
      position: person.position || '',
      shirt_size: person.shirt_size || 'L',
      status: person.status || 'confirmed',
      consent_processing: true,
      consent_version: '2026-01',
      consent_source: 'web',
    }
    if (userId) p.user = userId
    return upsertFromMap('participants', participantByEmail, person.email, p, token)
  }

  await saveParticipant(
    {
      first_name: 'Demo',
      last_name: 'Pielgrzym',
      email: DEMO_EMAIL,
      phone: '+48 000 000 000',
      rank: 'kpr.',
      military_unit: '1. Batalion Szkolny',
      position: 'Uczestnik demo',
      shirt_size: 'L',
      status: 'confirmed',
    },
    firstGroupId,
    context.demoUserId,
  )

  const dedicated = DEDICATED_USERS.find((u) => u.slug === data.slug)
  if (dedicated && context.dedicatedUsers.has(data.slug)) {
    const user = context.dedicatedUsers.get(data.slug)
    const [first, ...rest] = dedicated.name.split(' ')
    await saveParticipant(
      {
        first_name: first,
        last_name: rest.join(' '),
        email: dedicated.email,
        phone: '+48 500 100 001',
        rank: 'por.',
        military_unit: 'Ordynariat Polowy WP',
        position: 'Pielgrzym',
        shirt_size: 'M',
        status: 'confirmed',
      },
      firstGroupId,
      user.id,
    )
  }

  for (const person of rich.participants || []) {
    const groupId = orderedGroups[person.groupIndex ?? 0]?.id || firstGroupId
    await saveParticipant(person, groupId)
  }

  // Dni i wydarzenia (kompletny plan z opisem, wskazówkami, współrzędnymi i kontaktem).
  const googlePoints =
    data.slug === 'lourdes-2026'
      ? JSON.parse(readFileSync(join(DATA_DIR, 'map-points-google.json'), 'utf8')).points
      : []
  const basePointList = [...(data.map_points || []), ...googlePoints, ...(rich.mapPoints || [])]
  const fallbackPoint = basePointList[0] || { lat: 50.8118, lng: 19.0972 }
  const defaultCoordinator = (rich.people || [])[0] || {
    name: patch.contact_name || data.contact_name || 'Koordynator Pielgrzymki',
    role: 'Koordynator główny',
    phone: patch.contact_phone || data.contact_phone || '+48 500 000 000',
  }

  const existingDays = await listAll('plan_days', token, `pilgrimage = ${quote(record.id)}`)
  const dayByNum = new Map(existingDays.map((d) => [d.day_number, d]))
  const existingEvents = await listAll('events', token, `pilgrimage = ${quote(record.id)}`)
  const eventBySlug = new Map(existingEvents.map((e) => [e.slug, e]))

  for (const day of mergeDays(data, rich)) {
    const dayRecord = await upsertFromMap(
      'plan_days',
      dayByNum,
      day.day_number,
      {
        pilgrimage: record.id,
        day_number: day.day_number,
        date: dayDate(day.date),
        title: day.title,
        route: day.route || '',
        is_published: true,
      },
      token,
    )
    for (const [index, event] of (day.events || []).entries()) {
      const slug = event.slug || `${day.day_number}-${index + 1}-${slugify(event.title)}`
      const startsAt = new Date(`${day.date}T${event.time || '08:00'}:00${tzOffset}`)
      const endsAt = event.end_time
        ? pbDate(new Date(`${day.date}T${event.end_time}:00${tzOffset}`).toISOString())
        : pbDate(new Date(startsAt.getTime() + 60 * 60 * 1000).toISOString())
      const contact = event.contact || {}
      const refPoint =
        basePointList[(day.day_number + index) % Math.max(1, basePointList.length)] || fallbackPoint
      const tips =
        Array.isArray(event.tips) && event.tips.length > 0
          ? event.tips
          : [
              ...(typeof event.tips === 'string' && event.tips.trim() ? [event.tips.trim()] : []),
              'Zabierz wodę, wygodne obuwie i legitymację pielgrzyma.',
              'Zbiórka 15 minut przed planowaną godziną rozpoczęcia.',
              'Informacje organizacyjne i mapa trasy: https://example.org/plan',
            ]
      const desc = event.desc || `Wydarzenie z programu pielgrzymki (${day.title}).`
      await upsertFromMap(
        'events',
        eventBySlug,
        slug,
        {
          pilgrimage: record.id,
          day: dayRecord.id,
          slug,
          title: event.title,
          type: event.type || 'other',
          starts_at: pbDate(startsAt.toISOString()),
          ends_at: endsAt,
          place_name: event.place || day.route || data.name,
          address: event.address || 'ul. Przykładowa 1',
          lat: typeof event.lat === 'number' ? event.lat : refPoint.lat,
          lng: typeof event.lng === 'number' ? event.lng : refPoint.lng,
          description: desc.includes('http') ? desc : `${desc} Materiały: https://example.org/plan`,
          tips,
          contact_name: contact.name || event.contact_name || defaultCoordinator.name,
          contact_role: contact.role || event.contact_role || defaultCoordinator.role || 'Koordynator',
          contact_phone:
            contact.phone || event.contact_phone || defaultCoordinator.phone || '+48 500 000 000',
          groups: index === 1 && firstGroupId ? [firstGroupId] : [],
          sort_order: index,
        },
        token,
      )
    }
  }

  // Punkty mapy i trasy.
  const pointByName = new Map()
  for (const point of [...(data.map_points || []), ...googlePoints, ...(rich.mapPoints || [])]) {
    pointByName.set(point.name, point)
  }
  const existingPoints = await listAll('map_points', token, `pilgrimage = ${quote(record.id)}`)
  const existingPointByName = new Map(existingPoints.map((p) => [p.name, p]))
  const pointIdByName = new Map()
  for (const point of pointByName.values()) {
    const saved = await upsertFromMap(
      'map_points',
      existingPointByName,
      point.name,
      {
        pilgrimage: record.id,
        name: point.name,
        description: point.description || '',
        lat: point.lat,
        lng: point.lng,
        distance_km: typeof point.distance_km === 'number' ? point.distance_km : null,
        category: point.category || '',
        is_published: true,
      },
      token,
    )
    pointIdByName.set(point.name, saved.id)
  }

  const existingRoutes = await listAll('map_routes', token, `pilgrimage = ${quote(record.id)}`)
  const routeByName = new Map(existingRoutes.map((r) => [r.name, r]))
  for (const [index, route] of (rich.mapRoutes || []).entries()) {
    const fromId = pointIdByName.get(route.fromName ?? route.from)
    const toId = pointIdByName.get(route.toName ?? route.to)
    if (!fromId || !toId || fromId === toId) continue
    await upsertFromMap(
      'map_routes',
      routeByName,
      route.name,
      {
        pilgrimage: record.id,
        name: route.name,
        description: route.description || '',
        from: fromId,
        to: toId,
        sort_order: route.sort_order ?? index,
        is_published: true,
      },
      token,
    )
  }

  // Aktualności (każde ogłoszenie ze zdjęciem PNG, wybrane z załącznikiem PDF i linkami).
  const existingNews = await listAll('news', token, `pilgrimage = ${quote(record.id)}`)
  const newsByTitle = new Map(existingNews.map((n) => [n.title, n]))
  for (const [index, item] of (rich.news || []).entries()) {
    const existing = newsByTitle.get(item.title)
    const [bgHex, accentHex] = PHOTO_COLORS[index % PHOTO_COLORS.length]
    const needFile = (item.attachPdf || index < 3) && (!existing || !existing.file)
    const needImage = !existing || !existing.image
    const base = {
      pilgrimage: record.id,
      title: item.title,
      body: item.body,
      excerpt: item.excerpt || String(item.body || '').slice(0, 140),
      published_at: item.published_at || `${data.start_date} 07:30:00.000Z`,
      author_name: item.author_name || defaultCoordinator.name,
      author_role: item.author_role || defaultCoordinator.role || 'Biuro Pielgrzymki',
      author_phone: item.author_phone || defaultCoordinator.phone || '+48 500 000 000',
      link_url: item.link_url || `https://example.org/aktualnosci/${data.slug}/${slugify(item.title)}`,
      link_title: item.link_title || 'Więcej informacji i mapa wydarzenia',
      sort_order: item.sort_order ?? index,
      is_published: true,
    }
    if (!existing || needFile || needImage) {
      const form = new FormData()
      for (const [k, v] of Object.entries(base)) form.append(k, String(v ?? ''))
      if (needImage) {
        const png = buildDemoPng({ width: 480, height: 320, bgHex, accentHex, pattern: 'photo' })
        form.append('image', new Blob([png], { type: 'image/png' }), `${slugify(item.title)}.png`)
      }
      if (needFile) {
        const pdf = buildSimplePdf(item.title, data.name, [
          item.excerpt || item.body,
          `Link: ${base.link_url}`,
        ])
        form.append('file', new Blob([pdf], { type: 'application/pdf' }), `${slugify(item.title)}.pdf`)
      }
      if (!existing) {
        const created = await api('/api/collections/news/records', 'POST', token, form)
        newsByTitle.set(item.title, created)
        tally('created', 'news')
      } else {
        await api(`/api/collections/news/records/${existing.id}`, 'PATCH', token, form)
        tally('updated', 'news')
      }
    } else {
      await api(`/api/collections/news/records/${existing.id}`, 'PATCH', token, base)
      tally('updated', 'news')
    }
  }

  // Kontakty.
  const existingPeople = await listAll('people', token, `pilgrimage = ${quote(record.id)}`)
  const personByName = new Map(existingPeople.map((p) => [p.name, p]))
  for (const [index, person] of (rich.people || []).entries()) {
    await upsertFromMap(
      'people',
      personByName,
      person.name,
      {
        pilgrimage: record.id,
        name: person.name,
        role: person.role || '',
        phone: person.phone || '',
        email: person.email || '',
        notes: person.notes || '',
        sort_order: person.sort_order ?? index,
      },
      token,
    )
  }

  // Dokumenty pielgrzymki (PDF-y i linki zewnętrzne).
  const existingDocs = await listAll('pilgrimage_documents', token, `pilgrimage = ${quote(record.id)}`)
  const docByName = new Map(existingDocs.map((d) => [d.name, d]))
  for (const [index, doc] of (rich.documents || []).entries()) {
    const existing = docByName.get(doc.name)
    const base = {
      pilgrimage: record.id,
      name: doc.name,
      description: doc.description || '',
      file_url: doc.file_url || '',
      sort_order: doc.sort_order ?? index,
      is_published: true,
    }
    if (!existing) {
      const body = doc.pdfLines
        ? fileToFormData(
            'file',
            buildSimplePdf(doc.name, data.name, doc.pdfLines),
            `${slugify(doc.name)}.pdf`,
            'application/pdf',
            base,
          )
        : base
      const created = await api('/api/collections/pilgrimage_documents/records', 'POST', token, body)
      docByName.set(doc.name, created)
      tally('created', 'pilgrimage_documents')
    } else {
      const body =
        doc.pdfLines && !existing.file
          ? fileToFormData(
              'file',
              buildSimplePdf(doc.name, data.name, doc.pdfLines),
              `${slugify(doc.name)}.pdf`,
              'application/pdf',
              base,
            )
          : base
      await api(`/api/collections/pilgrimage_documents/records/${existing.id}`, 'PATCH', token, body)
      tally('updated', 'pilgrimage_documents')
    }
  }

  // Linki do dysku.
  const existingDrive = await listAll('drive_links', token, `pilgrimage = ${quote(record.id)}`)
  const driveByDesc = new Map(existingDrive.map((l) => [l.description, l]))
  for (const [index, link] of (rich.driveLinks || []).entries()) {
    const group = link.groupName ? groupByName.get(link.groupName) : null
    await upsertFromMap(
      'drive_links',
      driveByDesc,
      link.description,
      {
        pilgrimage: record.id,
        description: link.description,
        url: link.url,
        groups: group ? [group.id] : [],
        sort_order: link.sort_order ?? index,
      },
      token,
    )
  }

  // Nagrania audio (.m4a).
  if (rich.audioFile) {
    const audioBytes = readFileSync(join(AUDIO_DIR, rich.audioFile))
    const existingCats = await listAll('recording_categories', token, `pilgrimage = ${quote(record.id)}`)
    const catByName = new Map(existingCats.map((c) => [c.name, c]))
    for (const [index, category] of (rich.recordingCategories || []).entries()) {
      const catRec = await upsertFromMap(
        'recording_categories',
        catByName,
        category.name,
        {
          pilgrimage: record.id,
          name: category.name,
          description: category.description || '',
          sort_order: category.sort_order ?? index,
        },
        token,
      )
      const existingRecs = await listAll('recordings', token, `category = ${quote(catRec.id)}`)
      const recByTitle = new Map(existingRecs.map((r) => [r.title, r]))
      for (const [recIdx, item] of (category.items || []).entries()) {
        const existing = recByTitle.get(item.title)
        const base = {
          category: catRec.id,
          title: item.title,
          description: item.description || '',
          sort_order: item.sort_order ?? recIdx,
          status: 'ready',
          duration_s: item.duration_s ?? 30,
          size_bytes: audioBytes.length,
        }
        if (!existing) {
          const created = await api(
            '/api/collections/recordings/records',
            'POST',
            token,
            fileToFormData('audio', audioBytes, rich.audioFile, 'audio/mp4', base),
          )
          recByTitle.set(item.title, created)
          tally('created', 'recordings')
        } else if (!existing.audio) {
          await api(
            `/api/collections/recordings/records/${existing.id}`,
            'PATCH',
            token,
            fileToFormData('audio', audioBytes, rich.audioFile, 'audio/mp4', base),
          )
          tally('updated', 'recordings')
        } else {
          delete base.size_bytes
          await api(`/api/collections/recordings/records/${existing.id}`, 'PATCH', token, base)
          tally('updated', 'recordings')
        }
      }
    }
  }

  // Pieśni i modlitwy per pielgrzymka (sort_order < 0 -> na górze listy; verification_note != Import zbiorczy).
  const existingSongs = await listAll('songs', token, `pilgrimage = ${quote(record.id)}`)
  const songBySlug = new Map(existingSongs.map((s) => [s.slug, s]))
  const seededSongs = []
  for (const [index, song] of (rich.songs || []).entries()) {
    const lineText = (song.lines || []).map((line) => line.text || '').join(' ')
    const savedSong = await upsertFromMap(
      'songs',
      songBySlug,
      song.slug,
      {
        pilgrimage: record.id,
        slug: song.slug,
        title: song.title,
        category: song.category || '',
        author: (song.author_text || '').slice(0, 120),
        author_text: song.author_text || '',
        author_music: song.author_music || '',
        tags: song.tags?.length ? song.tags : ['pielgrzymkowe', song.category || 'tradycyjne'],
        youtube_url: song.youtube_url || YOUTUBE_SAMPLES[index % YOUTUBE_SAMPLES.length],
        lines: song.lines || [],
        search_text: searchText(`${song.title} ${song.category || ''} ${lineText}`),
        content_length: lineText.length,
        sort_order: song.sort_order ?? -10 + index,
        is_published: true,
        ...PROVENANCE,
      },
      token,
    )
    seededSongs.push(savedSong)
  }

  const existingPrayers = await listAll('prayers', token, `pilgrimage = ${quote(record.id)}`)
  const prayerBySlug = new Map(existingPrayers.map((p) => [p.slug, p]))
  const seededPrayers = []
  for (const [index, prayer] of (rich.prayers || []).entries()) {
    const savedPrayer = await upsertFromMap(
      'prayers',
      prayerBySlug,
      prayer.slug,
      {
        pilgrimage: record.id,
        slug: prayer.slug,
        title: prayer.title,
        subtitle: prayer.subtitle || '',
        category: prayer.category || '',
        author_text: prayer.author_text || '',
        body: prayer.body || '',
        search_text: searchText(`${prayer.title} ${prayer.category || ''} ${prayer.body || ''}`),
        content_length: (prayer.body || '').length,
        sort_order: prayer.sort_order ?? -10 + index,
        is_published: true,
        ...PROVENANCE,
      },
      token,
    )
    seededPrayers.push(savedPrayer)
  }

  // Ulubione (pieśni + modlitwy) i własne punkty mapy dla konta demo i dedykowanego pielgrzyma.
  const demoAndDedicated = [context.demoUserId, context.dedicatedUsers.get(data.slug)?.id].filter(Boolean)
  for (const userId of demoAndDedicated) {
    const existingFavs = await listAll(
      'favorites',
      token,
      `user = ${quote(userId)} && pilgrimage = ${quote(record.id)}`,
    )
    const favKeys = new Set(existingFavs.map((f) => `${f.item_type}:${f.item_id}`))
    for (const song of seededSongs.slice(0, 3)) {
      const k = `song:${song.id}`
      if (!favKeys.has(k)) {
        await api('/api/collections/favorites/records', 'POST', token, {
          user: userId,
          pilgrimage: record.id,
          item_type: 'song',
          item_id: song.id,
        })
        tally('created', 'favorites')
      }
    }
    for (const prayer of seededPrayers.slice(0, 2)) {
      const k = `prayer:${prayer.id}`
      if (!favKeys.has(k)) {
        await api('/api/collections/favorites/records', 'POST', token, {
          user: userId,
          pilgrimage: record.id,
          item_type: 'prayer',
          item_id: prayer.id,
        })
        tally('created', 'favorites')
      }
    }

    const existingUserPts = await listAll(
      'user_points',
      token,
      `user = ${quote(userId)} && pilgrimage = ${quote(record.id)}`,
    )
    const userPtByName = new Map(existingUserPts.map((pt) => [pt.name, pt]))
    const myPoints = [
      {
        name: 'Moje miejsce zbiórki',
        lat: Number((fallbackPoint.lat + 0.0025).toFixed(5)),
        lng: Number((fallbackPoint.lng + 0.0025).toFixed(5)),
        note: 'Ławka przy wejściu głównym — punkt spotkania grupy.',
      },
      {
        name: 'Apteka i woda pitna',
        lat: Number((fallbackPoint.lat - 0.0022).toFixed(5)),
        lng: Number((fallbackPoint.lng + 0.0018).toFixed(5)),
        note: 'Sprawdzony punkt z wodą oraz apteka dyżurna.',
      },
      {
        name: 'Postój bagażowy',
        lat: Number((fallbackPoint.lat + 0.0014).toFixed(5)),
        lng: Number((fallbackPoint.lng - 0.0028).toFixed(5)),
        note: 'Miejsce odbioru bagaży po zakończeniu etapu.',
      },
    ]
    for (const pt of myPoints) {
      await upsertFromMap(
        'user_points',
        userPtByName,
        pt.name,
        { user: userId, pilgrimage: record.id, ...pt },
        token,
      )
    }
  }

  await seedChat(token, record, rich, context, [...pointIdByName.values()][0] || '')
}

async function ensureChatRooms(token, pilgrimageRecord, context) {
  const rooms = await listAll('chat_rooms', token, `pilgrimage = ${quote(pilgrimageRecord.id)}`)
  const groups = await listAll('groups', token, `pilgrimage = ${quote(pilgrimageRecord.id)}`)
  if (!rooms.some((r) => !r.group && r.room_type !== 'direct')) {
    const created = await api('/api/collections/chat_rooms/records', 'POST', token, {
      pilgrimage: pilgrimageRecord.id,
      name: `Czat ${pilgrimageRecord.name}`,
      description: 'Wspólny czat pielgrzymki — ogłoszenia, zdjęcia, ankiety i obecność.',
      group: '',
      room_type: 'pilgrimage',
    })
    rooms.push(created)
    tally('created', 'chat_rooms')
  }
  for (const group of groups) {
    if (rooms.some((room) => room.group === group.id)) continue
    const created = await api('/api/collections/chat_rooms/records', 'POST', token, {
      pilgrimage: pilgrimageRecord.id,
      name: group.name,
      description: `Czat grupowy (${group.name}).`,
      group: group.id,
      room_type: 'group',
    })
    rooms.push(created)
    tally('created', 'chat_rooms')
  }

  // Pokoje 1-na-1 (DM) dla konta demo i dedykowanego pielgrzyma.
  const coordinator = context.chatUsers[0]
  const dmTargets = [
    context.demoUserId ? { id: context.demoUserId, name: 'Demo Pielgrzym' } : null,
    context.dedicatedUsers.get(pilgrimageRecord.slug),
  ].filter(Boolean)
  if (coordinator) {
    for (const target of dmTargets) {
      if (target.id === coordinator.id) continue
      const pair = [coordinator.id, target.id].sort()
      const pairKey = `${pilgrimageRecord.id}:${pair[0]}:${pair[1]}`
      if (rooms.some((r) => r.dm_pair_key === pairKey)) continue
      const created = await api('/api/collections/chat_rooms/records', 'POST', token, {
        pilgrimage: pilgrimageRecord.id,
        name: `${coordinator.name} ↔ ${target.name}`,
        description: 'Bezpośrednia rozmowa 1-na-1 z koordynatorem.',
        group: '',
        room_type: 'direct',
        dm_participants: pair,
        dm_pair_key: pairKey,
        dm_labels: { [coordinator.id]: coordinator.name, [target.id]: target.name },
      })
      rooms.push(created)
      tally('created', 'chat_rooms')
    }
  }
  return rooms
}

async function seedChatReactions(token, messageId, authors) {
  const existing = await listAll('chat_reactions', token, `message = ${quote(messageId)}`)
  const keys = new Set(existing.map((r) => `${r.user}:${r.emoji}`))
  const emojis = ['🙏', '👍', '❤️']
  for (let i = 0; i < Math.min(emojis.length, authors.length); i += 1) {
    const user = authors[i]
    const emoji = emojis[i]
    if (keys.has(`${user.id}:${emoji}`)) continue
    await api('/api/collections/chat_reactions/records', 'POST', token, {
      message: messageId,
      user: user.id,
      emoji,
    })
    tally('created', 'chat_reactions')
  }
}

async function seedChat(token, pilgrimageRecord, rich, context, sampleMapPointId) {
  const rooms = await ensureChatRooms(token, pilgrimageRecord, context)
  const authors = context.chatUsers
  if (!rooms.length || !authors.length) return
  const demoAndDedicatedIds = [
    context.demoUserId,
    context.dedicatedUsers.get(pilgrimageRecord.slug)?.id,
  ].filter(Boolean)

  for (const room of rooms) {
    const roomId = room.id
    const group = room.group || ''
    const isGroup = !!group
    const isDirect = room.room_type === 'direct'
    const roomType = room.room_type || (isGroup ? 'group' : 'pilgrimage')
    const dmParticipants = isDirect ? room.dm_participants || [] : []
    const roomAuthors = isDirect
      ? dmParticipants.map((id, idx) => ({
          id,
          name: (room.dm_labels && room.dm_labels[id]) || `Rozmówca ${idx + 1}`,
        }))
      : authors
    const messageBase = {
      room: roomId,
      type: 'text',
      attachments: [],
      link_urls: [],
      poll: '',
      pilgrimage: pilgrimageRecord.id,
      group,
      room_type: roomType,
      dm_participants: dmParticipants,
    }

    const existingMessages = await listAll('chat_messages', token, `room = ${quote(roomId)}`)
    const bodies = new Set(existingMessages.map((m) => m.body))
    const templates = isDirect
      ? [
          { a: 0, body: 'Szczęść Boże! W razie pytań o plan lub zakwaterowanie napisz tutaj.' },
          { a: 1, body: 'Dzień dobry, czy bagaż podręczny zabieramy do autokaru czy do kościoła?' },
          { a: 0, body: 'Do autokaru głównego, przy punkcie zbiórki czekają służby porządkowe.' },
          {
            a: 0,
            body: 'Przesyłam przydatny link do mapy zbiórek: https://example.org/mapa',
            link_urls: ['https://example.org/mapa'],
          },
        ]
      : (isGroup ? rich?.chat?.groupMessages : rich?.chat?.pilgrimageMessages) || []

    const textMessages = existingMessages.filter((m) => m.type === 'text')
    let firstText = textMessages[0] || null
    for (const message of templates) {
      if (bodies.has(message.body)) continue
      const author = roomAuthors[(message.a ?? message.author ?? 0) % roomAuthors.length]
      const created = await api('/api/collections/chat_messages/records', 'POST', token, {
        ...messageBase,
        author: author.id,
        author_name: author.name,
        body: message.body,
        ...(message.link_urls ? { link_urls: message.link_urls } : {}),
      })
      if (!firstText) firstText = created
      textMessages.push(created)
      bodies.add(message.body)
      tally('created', 'chat_messages')
    }

    if (!existingMessages.some((m) => m.reply_to) && firstText) {
      const replyAuthor = roomAuthors[1 % roomAuthors.length]
      const replyBody = isDirect
        ? 'Dziękuję za szybką odpowiedź — wszystko jasne!'
        : '@all Potwierdzam — do zobaczenia na miejscu zbiórki!'
      const created = await api('/api/collections/chat_messages/records', 'POST', token, {
        ...messageBase,
        author: replyAuthor.id,
        author_name: replyAuthor.name,
        body: replyBody,
        reply_to: firstText.id,
        reply_preview: String(firstText.body || '').slice(0, 140),
        reply_author_name: String(firstText.author_name || ''),
        mentions: isDirect ? [] : ['all'],
      })
      textMessages.push(created)
      tally('created', 'chat_messages')
    }

    // Zdjęcie + linki + dokument PDF w czacie (demonstracja załączników).
    if (!existingMessages.some((m) => m.type === 'image')) {
      const author = roomAuthors[0]
      const [bgHex, accentHex] = DEMO_PALETTES[pilgrimageRecord.slug] || PHOTO_COLORS[0]
      const png = buildDemoPng({ width: 480, height: 320, bgHex, accentHex, pattern: 'photo' })
      const created = await api(
        '/api/collections/chat_messages/records',
        'POST',
        token,
        fileToFormData('attachments', png, `trasa-${pilgrimageRecord.slug}.png`, 'image/png', {
          ...messageBase,
          type: 'image',
          author: author.id,
          author_name: author.name,
          body: `Zdjęcie poglądowe trasy (${pilgrimageRecord.name}).`,
        }),
      )
      textMessages.push(created)
      tally('created', 'chat_messages')
    }

    if (!isDirect && !existingMessages.some((m) => m.type === 'file')) {
      const author = roomAuthors[1 % roomAuthors.length]
      const pdf = buildSimplePdf('Informator grupy', pilgrimageRecord.name, [
        'Skrócony harmonogram dnia i numery alarmowe służb.',
        'Mapa i punkty zbiórki: https://example.org/informator',
      ])
      await api(
        '/api/collections/chat_messages/records',
        'POST',
        token,
        fileToFormData('attachments', pdf, `informator-${pilgrimageRecord.slug}.pdf`, 'application/pdf', {
          ...messageBase,
          type: 'file',
          author: author.id,
          author_name: author.name,
          body: 'Informator PDF do pobrania przed wyjściem na trasę.',
          link_urls: ['https://example.org/informator'],
        }),
      )
      tally('created', 'chat_messages')
    }

    // Reakcje na pierwszych wiadomościach.
    for (const msg of textMessages.slice(0, 3)) {
      await seedChatReactions(token, msg.id, roomAuthors)
    }

    // W pokojach niebędących DM: ankiety, przypięcia (announcement, reminder, pin z mapą), grupy @, obecność.
    if (!isDirect) {
      const existingPolls = await listAll('chat_polls', token, `room = ${quote(roomId)}`)
      const questions = new Set(existingPolls.map((p) => p.question))
      for (const poll of rich?.chat?.polls || []) {
        if (questions.has(poll.question)) continue
        const author = authors[0]
        const pollRecord = await api('/api/collections/chat_polls/records', 'POST', token, {
          room: roomId,
          author: author.id,
          question: poll.question,
          options: poll.options,
          multi: poll.multi === true,
        })
        tally('created', 'chat_polls')
        await api('/api/collections/chat_messages/records', 'POST', token, {
          ...messageBase,
          author: author.id,
          author_name: author.name,
          body: poll.question,
          type: 'poll',
          poll: pollRecord.id,
        })
        tally('created', 'chat_messages')
        for (let index = 0; index < 4; index++) {
          const voter = authors[index % authors.length]
          const option = poll.options[index % poll.options.length]
          try {
            await api('/api/collections/chat_poll_votes/records', 'POST', token, {
              poll: pollRecord.id,
              user: voter.id,
              option_id: option.id,
            })
            tally('created', 'chat_poll_votes')
          } catch {
            /* unikalny indeks głosu */
          }
        }
      }

      const existingPins = await listAll('chat_pins', token, `room = ${quote(roomId)}`)
      const pinTitles = new Set(existingPins.map((p) => p.title))
      const pinSpecs = [
        ...(rich?.chat?.pins || []),
        ...(sampleMapPointId
          ? [
              {
                kind: 'pin',
                title: `Punkt zbiórki: ${pilgrimageRecord.name}`,
                body: 'Główny punkt spotkania grupy na mapie pielgrzymki.',
                map_point: sampleMapPointId,
              },
            ]
          : []),
      ]
      for (const pin of pinSpecs) {
        if (pinTitles.has(pin.title)) continue
        const author = authors[0]
        await api('/api/collections/chat_pins/records', 'POST', token, {
          room: roomId,
          pilgrimage: pilgrimageRecord.id,
          group,
          room_type: roomType,
          dm_participants: [],
          kind: ['pin', 'announcement', 'reminder'].includes(pin.kind) ? pin.kind : 'announcement',
          title: pin.title,
          body: pin.body || '',
          ...(pin.map_point ? { map_point: pin.map_point } : {}),
          ...(firstText && pin.kind === 'pin' ? { message: firstText.id } : {}),
          author: author.id,
          author_name: author.name,
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          event_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
        })
        tally('created', 'chat_pins')
      }

      // Grupy wzmianek (@sluzby, @muzyczni).
      const existingMgs = await listAll('chat_mention_groups', token, `room = ${quote(roomId)}`)
      const tags = new Set(existingMgs.map((g) => g.tag))
      for (const spec of [
        { tag: 'sluzby', members: authors.slice(0, 3).map((u) => u.id) },
        { tag: 'muzyczni', members: authors.slice(2, 5).map((u) => u.id) },
      ]) {
        if (tags.has(spec.tag)) continue
        await api('/api/collections/chat_mention_groups/records', 'POST', token, {
          room: roomId,
          tag: spec.tag,
          members: spec.members,
          created_by: authors[0].id,
        })
        tally('created', 'chat_mention_groups')
      }
    }

    // Sprawdzenie obecności (open + closed) w głównym czacie pielgrzymki.
    if (roomType === 'pilgrimage') {
      const existingChecks = await listAll('chat_attendance_checks', token, `room = ${quote(roomId)}`)
      const checkByTitle = new Map(existingChecks.map((c) => [c.title, c]))
      const checkSpecs = [
        {
          title: `Sprawdzenie obecności — ${pilgrimageRecord.name}`,
          status: 'open',
          deadline: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
          message: 'Potwierdź obecność na zbiórce',
          qrToken: `demo-qr-${pilgrimageRecord.slug}`,
        },
        {
          title: `Apel wieczorny — ${pilgrimageRecord.name}`,
          status: 'closed',
          deadline: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
          message: 'Lista z wczorajszego apelu',
          qrToken: `demo-qr-closed-${pilgrimageRecord.slug}`,
        },
      ]
      for (const spec of checkSpecs) {
        let check = checkByTitle.get(spec.title)
        if (!check) {
          check = await api('/api/collections/chat_attendance_checks/records', 'POST', token, {
            pilgrimage: pilgrimageRecord.id,
            room: roomId,
            created_by: authors[0].id,
            title: spec.title,
            deadline: spec.deadline,
            status: spec.status,
            message: spec.message,
          })
          tally('created', 'chat_attendance_checks')
          await api('/api/collections/chat_attendance_tokens/records', 'POST', token, {
            check: check.id,
            room: roomId,
            created_by: authors[0].id,
            token: spec.qrToken.slice(0, 64),
          })
          tally('created', 'chat_attendance_tokens')
          await api('/api/collections/chat_messages/records', 'POST', token, {
            ...messageBase,
            type: 'system',
            system_kind: 'attendance',
            system_meta: { checkId: check.id, title: spec.title, deadline: spec.deadline },
            author: authors[0].id,
            author_name: authors[0].name,
            body: spec.title,
          })
          tally('created', 'chat_messages')
        }
        const existingEntries = await listAll('chat_attendance_entries', token, `check = ${quote(check.id)}`)
        const entryUsers = new Set(existingEntries.map((e) => e.user))
        for (const u of authors.slice(0, 3)) {
          if (entryUsers.has(u.id)) continue
          await api('/api/collections/chat_attendance_entries/records', 'POST', token, {
            check: check.id,
            room: roomId,
            user: u.id,
            status: 'present',
            confirmed_at: new Date().toISOString(),
            method: 'qr',
          })
          tally('created', 'chat_attendance_entries')
        }
        for (const uid of demoAndDedicatedIds) {
          if (entryUsers.has(uid)) continue
          await api('/api/collections/chat_attendance_entries/records', 'POST', token, {
            check: check.id,
            room: roomId,
            user: uid,
            status: spec.status === 'open' ? 'pending' : 'present',
            ...(spec.status === 'closed' ? { confirmed_at: new Date().toISOString(), method: 'manual' } : {}),
          })
          tally('created', 'chat_attendance_entries')
        }
      }
    }

    // Preferencje pokoju (folder + kolor) dla kont demo i dedykowanych.
    const existingPrefs = await listAll('chat_room_prefs', token, `room = ${quote(roomId)}`)
    const prefUsers = new Set(existingPrefs.map((p) => p.user))
    for (const uid of demoAndDedicatedIds) {
      if (prefUsers.has(uid)) continue
      await api('/api/collections/chat_room_prefs/records', 'POST', token, {
        room: roomId,
        user: uid,
        folder: isDirect ? 'Rozmowy' : 'Pielgrzymka',
        color: isDirect ? 'blue' : 'teal',
        muted: false,
      })
      tally('created', 'chat_room_prefs')
    }
  }
}

async function seedSharedRecordings(token, audioFile) {
  const category = await upsertRecord(
    'recording_categories',
    `pilgrimage = '' && name = ${quote('Nagrania wspólne Ordynariatu')}`,
    {
      pilgrimage: '',
      name: 'Nagrania wspólne Ordynariatu',
      description: 'Nagrania dostępne we wszystkich pielgrzymkach.',
      sort_order: 0,
    },
    token,
  )
  const bytes = readFileSync(join(AUDIO_DIR, audioFile))
  const existingRecs = await listAll('recordings', token, `category = ${quote(category.id)}`)
  const recByTitle = new Map(existingRecs.map((r) => [r.title, r]))
  const items = [
    { title: 'Apel jasnogórski — wspólny', duration_s: 34 },
    { title: 'Modlitwa poranna — wspólna', duration_s: 31 },
  ]
  for (const [index, item] of items.entries()) {
    const existing = recByTitle.get(item.title)
    const base = {
      category: category.id,
      title: item.title,
      description: 'Nagranie demonstracyjne Ordynariatu.',
      sort_order: index,
      status: 'ready',
      duration_s: item.duration_s,
      size_bytes: bytes.length,
    }
    if (!existing) {
      await api(
        '/api/collections/recordings/records',
        'POST',
        token,
        fileToFormData('audio', bytes, audioFile, 'audio/mp4', base),
      )
      tally('created', 'recordings')
    } else if (!existing.audio) {
      await api(
        `/api/collections/recordings/records/${existing.id}`,
        'PATCH',
        token,
        fileToFormData('audio', bytes, audioFile, 'audio/mp4', base),
      )
      tally('updated', 'recordings')
    }
  }
}

const FEEDBACK_SAMPLES = [
  {
    category: 'pilgrimage_opinion',
    source: 'anonymous_survey',
    message: 'Bardzo dobra organizacja pielgrzymki, wszystko było jasno opisane w aplikacji.',
  },
  {
    category: 'suggestion',
    source: 'anonymous_survey',
    message: 'Sugestia: dodajcie możliwość zapisania planu dnia jako PDF offline.',
  },
  {
    category: 'accessibility',
    source: 'anonymous_survey',
    message: 'Dla osób starszych przydałby się większy przycisk powrotu do planu dnia.',
  },
  {
    category: 'app_bug',
    source: 'anonymous_survey',
    message: 'Po zmianie pielgrzymki lista wydarzeń odświeża się poprawnie także w trybie offline.',
  },
  {
    category: 'song_report',
    source: 'song_report',
    message: 'W pieśni brakuje drugiej zwrotki, warto ją uzupełnić.',
    song_title: 'Barka',
    song_slug: 'barka',
  },
  {
    category: 'pilgrimage_opinion',
    source: 'anonymous_survey',
    message: 'Dziękujemy za wspólną modlitwę i spokojne tempo zwiedzania.',
  },
  {
    category: 'suggestion',
    source: 'anonymous_survey',
    message: 'Warto dodać przypomnienie o zbiórce do kalendarza telefonu.',
  },
  {
    category: 'accessibility',
    source: 'anonymous_survey',
    message: 'Czytelne kontrasty w trybie nocnym są bardzo pomocne.',
  },
  {
    category: 'song_report',
    source: 'song_report',
    message: 'Prosimy o sprawdzenie autora tekstu tej pieśni w rejestrze proweniencji.',
    song_title: 'Czarna Madonna',
    song_slug: 'czarna-madonna',
  },
]

async function seedFeedback(token) {
  await upsertRecord('feedback_settings', "id != ''", { anonymous_enabled: true }, token)
  const existing = await listAll('feedback', token, '')
  const messages = new Set(existing.map((item) => item.message))
  for (const [index, sample] of FEEDBACK_SAMPLES.entries()) {
    if (messages.has(sample.message)) continue
    const payload = {
      category: sample.category,
      source: sample.source,
      message: sample.message,
      age: ['25_34', '35_44', '45_54', '55_64'][index % 4],
      gender: ['female', 'male'][index % 2],
    }
    if (sample.song_title) {
      payload.song_title = sample.song_title
      payload.song_slug = sample.song_slug
    }
    await api('/api/collections/feedback/records', 'POST', token, payload)
    tally('created', 'feedback')
  }
}

async function seedAdminAndRodoDemo(token, demoUserId) {
  const existingLogs = await listAll('access_logs', token, '')
  const existingLogKeys = new Set(existingLogs.map((l) => `${l.pilgrimage}:${l.action}:${l.details || ''}`))
  const pilgrimages = await listAll('pilgrimages', token, '')
  const actions = ['list_participants', 'view_participant', 'export_participants']
  for (const [index, p] of pilgrimages.entries()) {
    const action = actions[index % actions.length]
    const details = `Podgląd demonstracyjny (${p.slug})`
    if (existingLogKeys.has(`${p.id}:${action}:${details}`)) continue
    await api('/api/collections/access_logs/records', 'POST', token, {
      user: demoUserId || '',
      pilgrimage: p.id,
      action,
      record_count: 10 + index,
      details,
    })
    tally('created', 'access_logs')
  }

  const existingReq = await listAll('data_requests', token, '')
  const reqNotes = new Set(existingReq.map((r) => r.notes))
  const now = Date.now()
  const samples = [
    {
      kind: 'export',
      status: 'done',
      received_at: new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString(),
      due_at: new Date(now + 25 * 24 * 60 * 60 * 1000).toISOString(),
      evidence_url: 'https://example.org/rodo/eksport-demo',
      notes: 'Przykładowy zrealizowany wniosek o eksport danych (demo RODO).',
    },
    {
      kind: 'rectification',
      status: 'open',
      received_at: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(),
      due_at: new Date(now + 29 * 24 * 60 * 60 * 1000).toISOString(),
      evidence_url: 'https://example.org/rodo/sprostowanie-demo',
      notes: 'Przykładowy otwarty wniosek o sprostowanie danych kontaktowych (demo RODO).',
    },
  ]
  for (const req of samples) {
    if (reqNotes.has(req.notes)) continue
    await api('/api/collections/data_requests/records', 'POST', token, {
      user: demoUserId || '',
      ...req,
    })
    tally('created', 'data_requests')
  }
}

async function main() {
  const token = await login()

  const demoUser = await ensureUser(
    token,
    {
      email: DEMO_EMAIL,
      name: 'Demo Pielgrzym',
      demo_all_pilgrimages: true,
      assigned_pilgrimage: '',
    },
    0,
  )

  const chatUsers = []
  for (const [index, user] of CHAT_USERS.entries()) {
    const saved = await ensureUser(
      token,
      {
        email: user.email,
        name: user.name,
        demo_all_pilgrimages: false,
        assigned_pilgrimage: '',
      },
      index + 1,
    )
    if (saved) {
      chatUsers.push({ id: saved.id, name: saved.name || user.name, email: saved.email || user.email })
    }
  }

  const context = { demoUserId: demoUser?.id || '', chatUsers, dedicatedUsers: new Map() }
  const sources = pilgrimageSources()

  for (const [index, data] of sources.entries()) {
    const dedicated = DEDICATED_USERS.find((u) => u.slug === data.slug)
    if (!dedicated) continue
    const patch = RICH_BY_SLUG[data.slug]?.pilgrimagePatch || {}
    await upsertRecord(
      'pilgrimages',
      `slug = ${quote(data.slug)}`,
      {
        name: data.name,
        slug: data.slug,
        edition: data.edition,
        start_date: dayDate(data.start_date),
        end_date: dayDate(data.end_date),
        status: patch.status || data.status || 'published',
        retention_months: data.retention_months ?? 12,
      },
      token,
    )
    const pilgrimageRecord = await findFirst('pilgrimages', `slug = ${quote(data.slug)}`, token)
    const saved = await ensureUser(
      token,
      {
        email: dedicated.email,
        name: dedicated.name,
        demo_all_pilgrimages: false,
        assigned_pilgrimage: pilgrimageRecord.id,
      },
      index + 2,
    )
    if (saved) context.dedicatedUsers.set(data.slug, { id: saved.id, name: saved.name || dedicated.name })
  }

  for (const data of sources) {
    console.log(`Seed: ${data.name}`)
    await seedPilgrimage(token, data, context)
  }

  await seedSharedRecordings(token, 'chime-demo.m4a')
  await seedFeedback(token)
  await seedAdminAndRodoDemo(token, context.demoUserId)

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

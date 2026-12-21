// Generator realistycznego zbioru danych do testów obciążeniowych (ADR-0111, #558).
// Idempotentny: każdy rekord ma deterministyczny klucz naturalny (e-mail, nazwa,
// treść wiadomości), więc ponowny przebieg niczego nie duplikuje. Tworzy wyłącznie
// fikcyjne dane w domenie example.com i rozmawia tylko z PB_URL.
import { randomBytes } from 'node:crypto'

const BASE = (process.env.PB_URL || 'http://127.0.0.1:8090').replace(/\/+$/, '')
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD
const PARTICIPANTS = Number(process.env.LOAD_PARTICIPANTS || 500)
const GROUPS = Number(process.env.LOAD_GROUPS || 20)
const MESSAGES = Number(process.env.LOAD_MESSAGES || 1000)
const MAP_POINTS = Number(process.env.LOAD_MAP_POINTS || 100)

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('Ustaw PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD (konto superusera PocketBase).')
  process.exit(1)
}

const stats = { created: 0, skipped: 0 }
const pad = (value, width = 4) => String(value).padStart(width, '0')

async function api(path, method, token, body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status !== 200) {
    throw new Error(`${method} ${path} → ${response.status}: ${(await response.text()).slice(0, 200)}`)
  }
  return response.json()
}

async function findFirst(collection, filter, token) {
  const result = await api(
    `/api/collections/${collection}/records?filter=${encodeURIComponent(filter)}&perPage=1`,
    'GET',
    token,
  )
  return result.items?.length ? result.items[0] : null
}

// Upsert po kluczu naturalnym: istniejący rekord zostaje, brakujący jest tworzony.
async function ensure(collection, filter, data, token) {
  const existing = await findFirst(collection, filter, token)
  if (existing) {
    stats.skipped += 1
    return existing
  }
  const record = await api(`/api/collections/${collection}/records`, 'POST', token, data)
  stats.created += 1
  return record
}

async function authenticate() {
  const response = await fetch(`${BASE}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  })
  if (!response.ok) throw new Error(`Logowanie administratora nie powiodło się: ${response.status}`)
  return (await response.json()).token
}

const token = await authenticate()

const pilgrimage = await ensure(
  'pilgrimages',
  'slug = "load-test"',
  {
    name: 'Pielgrzymka obciążeniowa',
    slug: 'load-test',
    edition: 1,
    start_date: '2026-07-01 00:00:00.000Z',
    end_date: '2026-07-08 00:00:00.000Z',
    status: 'published',
    retention_months: 12,
  },
  token,
)

const groups = []
for (let i = 1; i <= GROUPS; i += 1) {
  const name = `Grupa obciążeniowa ${pad(i, 2)}`
  groups.push(
    await ensure(
      'groups',
      `pilgrimage = "${pilgrimage.id}" && name = "${name}"`,
      { pilgrimage: pilgrimage.id, name, capacity: 50, sort_order: i },
      token,
    ),
  )
  if (i % 100 === 0) console.log(`Grupy: ${i}/${GROUPS}`)
}

for (let i = 1; i <= PARTICIPANTS; i += 1) {
  const email = `load-${pad(i)}@example.com`
  await ensure(
    'participants',
    `email = "${email}"`,
    {
      pilgrimage: pilgrimage.id,
      group: groups[(i - 1) % groups.length].id,
      first_name: 'Pielgrzym',
      last_name: `Obciążeniowy ${pad(i)}`,
      email,
      phone: `500${pad(i, 6)}`,
      status: 'confirmed',
      consent_processing: true,
    },
    token,
  )
  if (i % 100 === 0) console.log(`Uczestnicy: ${i}/${PARTICIPANTS}`)
}

for (let i = 1; i <= MAP_POINTS; i += 1) {
  const name = `Punkt obciążeniowy ${pad(i, 3)}`
  await ensure(
    'map_points',
    `pilgrimage = "${pilgrimage.id}" && name = "${name}"`,
    {
      pilgrimage: pilgrimage.id,
      name,
      description: 'Fikcyjny punkt testu obciążeniowego.',
      lat: 50.06 + i * 0.0005,
      lng: 19.94 + i * 0.0005,
      // Kategorie z AGENTS.md § 14, cyklicznie.
      category: [
        'parking',
        'sklepy',
        'restauracja',
        'punkty',
        'atrakcje',
        'nocleg',
        'sanktuarium',
        'miasto',
        'start',
        'inne',
      ][i % 10],
      is_published: true,
    },
    token,
  )
  if (i % 100 === 0) console.log(`Punkty mapy: ${i}/${MAP_POINTS}`)
}

// Autor wiadomości: techniczne konto czatu. Hasło losowe, nigdy nie logowane.
const botPassword = `${randomBytes(16).toString('hex')}Aa1!`
const bot = await ensure(
  'users',
  'email = "load-bot@example.com"',
  {
    email: 'load-bot@example.com',
    password: botPassword,
    passwordConfirm: botPassword,
    role: 'user',
    verified: true,
    name: 'Bot obciążeniowy',
  },
  token,
)

const rooms = []
for (const [index, group] of groups.entries()) {
  rooms.push(
    await ensure(
      'chat_rooms',
      `pilgrimage = "${pilgrimage.id}" && group = "${group.id}"`,
      { pilgrimage: pilgrimage.id, group: group.id, name: `Pokój ${pad(index + 1, 2)}` },
      token,
    ),
  )
}

for (let i = 1; i <= MESSAGES; i += 1) {
  const room = rooms[(i - 1) % rooms.length]
  const body = `Wiadomość obciążeniowa ${pad(i)}`
  await ensure(
    'chat_messages',
    `room = "${room.id}" && body = "${body}"`,
    {
      room: room.id,
      author: bot.id,
      author_name: 'Bot obciążeniowy',
      type: 'text',
      body,
      pilgrimage: pilgrimage.id,
      group: room.group,
    },
    token,
  )
  if (i % 100 === 0) console.log(`Wiadomości: ${i}/${MESSAGES}`)
}

console.log(`Gotowe: ${stats.created} utworzonych, ${stats.skipped} pominiętych (idempotentnie).`)

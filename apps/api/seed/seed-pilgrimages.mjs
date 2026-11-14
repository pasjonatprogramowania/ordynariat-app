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

async function ensureChatDemoUsers(token) {
  const specs = [
    { email: 'chat.anna@example.com', name: 'Anna Kowalska' },
    { email: 'chat.jan@example.com', name: 'Jan Nowak' },
    { email: 'chat.piotr@example.com', name: 'Piotr Zieliński' },
  ]
  const ids = []
  for (const u of specs) {
    let rec = await findFirst('users', `email = ${quote(u.email)}`, token)
    if (!rec) {
      try {
        await api('/api/collections/users/records', 'POST', token, {
          email: u.email,
          emailVisibility: true,
          verified: true,
          role: 'user',
          is_superadmin: false,
          demo_all_pilgrimages: false,
          assigned_pilgrimage: '',
          name: u.name,
          password: 'DemoChat!12345',
          passwordConfirm: 'DemoChat!12345',
        })
      } catch {
        // może istnieć lub wymagać innych pól — spróbuj znaleźć ponownie
      }
      rec = await findFirst('users', `email = ${quote(u.email)}`, token)
    }
    if (!rec) {
      try {
        const any = await api('/api/collections/users/records?perPage=1', 'GET', token)
        rec = any.items && any.items[0] ? any.items[0] : null
      } catch {
        rec = null
      }
    }
    if (rec) ids.push({ id: rec.id, name: rec.name || u.name })
  }
  const seen = new Set()
  return ids.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
}

async function seedChatForPilgrimage(token, pilgrimageRecord) {
  try {
    const pgId = pilgrimageRecord.id
    const roomsRes = await api(
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage = ${quote(pgId)}`)}&perPage=100`,
      'GET',
      token,
    )
    const rooms = roomsRes.items || []
    if (!rooms.length) return
    const authors = await ensureChatDemoUsers(token)
    if (!authors.length) return
    for (const room of rooms) {
      const roomId = room.id
      const group = room.group || ''
      const isGroup = !!group

      const existingMessages = await api(
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room = ${quote(roomId)} && type != 'poll'`)}&perPage=1`,
        'GET',
        token,
      )
      if (!existingMessages.items || existingMessages.items.length === 0) {
        const msgs = isGroup
          ? [
              { a: 0, body: 'Dzień dobry! Tutaj ustalamy szczegóły naszej grupy.' },
              { a: 1, body: 'Super, będę na zbiórce o wyznaczonej godzinie.' },
              { a: 2, body: 'Czy ktoś wie, gdzie jest punkt spotkania?' },
            ]
          : [
              { a: 0, body: 'Szczęść Boże! Witamy na czacie pielgrzymki.' },
              { a: 1, body: 'Dziękuję za organizację — nie mogę się doczekać wyjazdu.' },
              { a: 2, body: 'Proszę o informację, o której godzinie jest zbiórka pierwszego dnia.' },
            ]
        for (let i = 0; i < msgs.length; i++) {
          const au = authors[msgs[i].a % authors.length]
          try {
            await api('/api/collections/chat_messages/records', 'POST', token, {
              room: roomId,
              author: au.id,
              author_name: au.name,
              body: msgs[i].body,
              type: 'text',
              attachments: [],
              link_urls: [],
              poll: '',
              pilgrimage: pgId,
              group,
            })
          } catch {
            /* ignore */
          }
        }
      }

      const existingPolls = await api(
        `/api/collections/chat_polls/records?filter=${encodeURIComponent(`room = ${quote(roomId)}`)}&perPage=1`,
        'GET',
        token,
      )
      if (!existingPolls.items || existingPolls.items.length === 0) {
        try {
          const au = authors[0]
          const question = isGroup
            ? 'O której godzinie zbieramy się w naszej grupie?'
            : 'O której godzinie wolisz wspólną modlitwę?'
          const options = isGroup
            ? [
                { id: 'o1', label: '7:00' },
                { id: 'o2', label: '8:00' },
                { id: 'o3', label: '21:00' },
              ]
            : [
                { id: 'o1', label: '7:00' },
                { id: 'o2', label: '8:00' },
                { id: 'o3', label: '21:00' },
              ]
          const poll = await api('/api/collections/chat_polls/records', 'POST', token, {
            room: roomId,
            author: au.id,
            question,
            options,
            multi: false,
          })
          await api('/api/collections/chat_messages/records', 'POST', token, {
            room: roomId,
            author: au.id,
            author_name: au.name,
            body: question,
            type: 'poll',
            attachments: [],
            link_urls: [],
            poll: poll.id,
            pilgrimage: pgId,
            group,
          })
        } catch {
          /* ignore */
        }
      }

      const pollsForVotes = await api(
        `/api/collections/chat_polls/records?filter=${encodeURIComponent(`room = ${quote(roomId)}`)}&perPage=1`,
        'GET',
        token,
      )
      const activePoll = pollsForVotes.items && pollsForVotes.items[0]
      if (activePoll) {
        const existingVotes = await api(
          `/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(`poll = ${quote(activePoll.id)}`)}&perPage=1`,
          'GET',
          token,
        )
        if (!existingVotes.items || existingVotes.items.length === 0) {
          const voteChoices = ['o1', 'o2', 'o1']
          for (let i = 0; i < authors.length; i++) {
            try {
              await api('/api/collections/chat_poll_votes/records', 'POST', token, {
                poll: activePoll.id,
                user: authors[i].id,
                option_id: voteChoices[i % voteChoices.length],
              })
            } catch {
              /* ignore */
            }
          }
        }
      }
    }
  } catch (err) {
    console.error(
      `[chat-seed] ${pilgrimageRecord.slug || pilgrimageRecord.id}: ${err && err.message ? err.message : err}`,
    )
  }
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

  await seedChatForPilgrimage(token, record)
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

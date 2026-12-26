// B-12: idempotentny seed pielgrzymki demonstracyjnej.
// Źródło: apps/api/seed/data/prototype/*.json (prototyp).
// Mapowanie pól: apps/api/seed/README.md. Tylko stdlib Node, fetch globalny.
// Uruchomienie: npm run pb:seed (PB_URL domyślnie http://127.0.0.1:8090,
// PB_ADMIN_EMAIL / PB_ADMIN_PASSWORD ze środowiska).
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { escapeFilterValue } from '../content/import.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DATA = join(ROOT, 'apps', 'api', 'seed', 'data', 'prototype')
const CONTENT = join(ROOT, 'apps', 'api', 'content', 'catalog.json')
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD

// Nikt nie używa tego hasła (logowanie kodem OTP), ale PocketBase wymaga wartości przy zapisie konta.
const randomPassword = () => `demo-${randomBytes(16).toString('hex')}`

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
const PROVENANCE_FIELDS = [
  'license_status',
  'license_code',
  'license_url',
  'source_name',
  'source_url',
  'source_page',
  'source_accessed_at',
  'verified_at',
  'verified_by',
  'verification_note',
  'attribution',
  'death_dates',
  'author_text',
  'author_music',
  'translator',
  'second_source_name',
  'second_source_url',
]

async function upsert(collection, filter, data, token) {
  const existing = await findFirst(collection, filter, token)
  if (existing) {
    // Nie nadpisuj zweryfikowanej proweniencji treści przez domyślne 'unknown'
    // z seeda — inaczej ponowny seed cofa publikację.
    const payload = { ...data }
    // Stan publikacji jest decyzją redakcyjną, nie danymi seeda.
    delete payload.is_published
    if (
      existing.license_status &&
      existing.license_status !== 'unknown' &&
      payload.license_status === 'unknown'
    ) {
      for (const field of PROVENANCE_FIELDS) delete payload[field]
    }
    await api(`/api/collections/${collection}/records/${existing.id}`, 'PATCH', token, payload)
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
  // T-04: --dry-run nie wymaga serwera i nie zapisuje niczego.
  if (process.argv.includes('--dry-run')) {
    console.log('DRY-RUN: seed pominięty — brak zapisu do bazy.')
    return
  }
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

  const DEMO_EMAIL = ['demo', 'user.pl'].join('@')
  // Konto demo pielgrzyma ma zobaczyć przykładowy czat pielgrzymki demo.
  // ADR-0048 nie dodaje klauzuli DEMO do reguł czatu, ale uczestnik tej samej
  // pielgrzymki widzi jej pokoje — dlatego wiążemy konto demo z fikcyjnym
  // uczestnikiem wyłącznie w pielgrzymce demonstracyjnej.
  let demoUser = await findFirst('users', `email = '${DEMO_EMAIL}'`, token)
  if (!demoUser) {
    try {
      const password = randomPassword()
      demoUser = await api('/api/collections/users/records', 'POST', token, {
        email: DEMO_EMAIL,
        emailVisibility: true,
        verified: true,
        role: 'user',
        is_superadmin: false,
        demo_all_pilgrimages: true,
        assigned_pilgrimage: '',
        password,
        passwordConfirm: password,
      })
    } catch {
      demoUser = await findFirst('users', `email = '${DEMO_EMAIL}'`, token)
    }
  }
  if (demoUser) {
    const demoGroup = await findFirst(
      'groups',
      `pilgrimage = '${pgRec.id}' && name = 'Grupa św. Krzysztofa'`,
      token,
    )
    // Preferuj aktywne zgłoszenie: reaktywacja anulowanego duplikatu łamie
    // częściowe indeksy unikalne (user/email, pilgrimage) z 1751007900 (#582).
    await upsert(
      'participants',
      `pilgrimage = '${pgRec.id}' && email = '${DEMO_EMAIL}' && status != 'cancelled'`,
      {
        pilgrimage: pgRec.id,
        user: demoUser.id,
        group: demoGroup ? demoGroup.id : '',
        first_name: 'Demo',
        last_name: 'Pielgrzym',
        email: DEMO_EMAIL,
        phone: '+48 000 000 000',
        status: 'confirmed',
        consent_processing: true,
      },
      token,
    )
  }

  // Fikcyjni uczestnicy do testu wyszukiwania w panelu (dane demo, RODO:
  // example.com, telefon zastępczy, bez PESEL). Klucz naturalny: pielgrzymka + e-mail.
  // Katalog RODO DM pokazuje tylko uczestników powiązanych z kontem (`user != ""`),
  // więc konta demo czatu tworzymy przed uczestnikami.
  const chatUsers = await ensureChatDemoUsers(token)
  const chatUserId = (email) => chatUsers.find((u) => u.email === email)?.id || ''
  const demoParticipants = [
    {
      first_name: 'Jan',
      last_name: 'Przykładowy',
      email: 'jan.przykladowy@example.com',
      user: chatUserId('chat.jan@example.com'),
    },
    {
      first_name: 'Anna',
      last_name: 'Testowa',
      email: 'anna.testowa@example.com',
      user: chatUserId('chat.anna@example.com'),
    },
    {
      first_name: 'Piotr',
      last_name: 'Demonstracyjny',
      email: 'piotr.demonstracyjny@example.com',
      user: chatUserId('chat.piotr@example.com'),
    },
  ]
  for (const person of demoParticipants) {
    await upsert(
      'participants',
      `pilgrimage = '${pgRec.id}' && email = '${person.email}' && status != 'cancelled'`,
      {
        pilgrimage: pgRec.id,
        ...person,
        phone: '+48 000 000 000',
        status: 'confirmed',
        consent_processing: true,
      },
      token,
    )
  }

  // Treści pochodzą z rejestru proweniencji (ADR-0018). Rekordy bez
  // potwierdzonej licencji i recenzji pozostają `is_published = false`.
  const catalog = JSON.parse(readFileSync(CONTENT, 'utf8'))
  for (const item of catalog.items) {
    if (item.pilgrimage_slug !== pg.slug) continue
    const collection = item.item_type === 'song' ? 'songs' : 'prayers'
    const common = {
      pilgrimage: pgRec.id,
      slug: item.slug,
      title: item.title,
      category: item.category || '',
      sort_order: item.sort_order ?? 0,
      is_published: item.is_published === true,
      author_text: item.author_text || '',
      author_music: item.author_music || '',
      translator: item.translator || '',
      arrangement: item.arrangement || '',
      death_dates: item.death_dates || '',
      source_name: item.source_name || '',
      source_url: item.source_url || '',
      source_page: item.source_page || '',
      source_accessed_at: item.source_accessed_at || '',
      second_source_name: item.second_source_name || '',
      second_source_url: item.second_source_url || '',
      license_status: item.license_status || 'unknown',
      license_code: item.license_code || '',
      license_url: item.license_url || '',
      attribution: item.attribution || '',
      verified_at: item.verified_at || '',
      verified_by: item.verified_by || '',
      verification_note: item.verification_note || '',
    }
    const payload =
      item.item_type === 'song'
        ? {
            ...common,
            author: (item.author_text || '').slice(0, 120),
            tags: item.tags || [],
            lines: item.lines || [],
          }
        : { ...common, subtitle: item.subtitle || '', body: item.body || '' }
    await upsert(
      collection,
      `pilgrimage = '${pgRec.id}' && slug = "${escapeFilterValue(item.slug)}"`,
      payload,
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
        `pilgrimage = '${pgRec.id}' && slug = "${escapeFilterValue(ev.id)}"`,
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
      `pilgrimage = '${pgRec.id}' && name = "${escapeFilterValue(pl.title)}"`,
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

  await seedChatForPilgrimage(token, pgRec)
  const c = stats.created
  const u = stats.updated
  const names = [...new Set([...Object.keys(c), ...Object.keys(u)])].sort()
  for (const n of names) console.log(`${n}: utworzone=${c[n] || 0} zaktualizowane=${u[n] || 0}`)
  console.log('OK: seed zakończony (idempotentny — ponowne uruchomienie nie duplikuje).')
}

async function ensureChatDemoUsers(token) {
  const specs = [
    { email: 'chat.anna@example.com', name: 'Anna Kowalska' },
    { email: 'chat.jan@example.com', name: 'Jan Nowak' },
    { email: 'chat.piotr@example.com', name: 'Piotr Zieliński' },
  ]
  const ids = []
  for (const u of specs) {
    let rec = await findFirst('users', `email = '${u.email}'`, token)
    if (!rec) {
      try {
        const password = randomPassword()
        await api('/api/collections/users/records', 'POST', token, {
          email: u.email,
          emailVisibility: true,
          verified: true,
          role: 'user',
          is_superadmin: false,
          demo_all_pilgrimages: false,
          assigned_pilgrimage: '',
          name: u.name,
          password,
          passwordConfirm: password,
        })
      } catch {
        /* ignore */
      }
      rec = await findFirst('users', `email = '${u.email}'`, token)
    }
    if (!rec) {
      try {
        const any = await api('/api/collections/users/records?perPage=1', 'GET', token)
        rec = any.items && any.items[0] ? any.items[0] : null
      } catch {
        rec = null
      }
    }
    if (rec) ids.push({ id: rec.id, name: rec.name || u.name, email: u.email })
  }
  const seen = new Set()
  return ids.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
}

async function seedChatForPilgrimage(token, pilgrimageRecord) {
  try {
    const pgId = pilgrimageRecord.id
    const roomsRes = await api(
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage = '${pgId}'`)}&perPage=100`,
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

      const roomType = room.room_type || (isGroup ? 'group' : 'pilgrimage')
      const existingMessages = await api(
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room = '${roomId}' && type != 'poll'`)}&perPage=1`,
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
              room_type: roomType,
              dm_participants: [],
            })
          } catch {
            /* ignore */
          }
        }
      }

      const existingPolls = await api(
        `/api/collections/chat_polls/records?filter=${encodeURIComponent(`room = '${roomId}'`)}&perPage=1`,
        'GET',
        token,
      )
      if (!existingPolls.items || existingPolls.items.length === 0) {
        try {
          const au = authors[0]
          const question = isGroup
            ? 'O której godzinie zbieramy się w naszej grupie?'
            : 'O której godzinie wolisz wspólną modlitwę?'
          const options = [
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
            room_type: roomType,
            dm_participants: [],
          })
        } catch {
          /* ignore */
        }
      }

      const pollsForVotes = await api(
        `/api/collections/chat_polls/records?filter=${encodeURIComponent(`room = '${roomId}'`)}&perPage=1`,
        'GET',
        token,
      )
      const activePoll = pollsForVotes.items && pollsForVotes.items[0]
      if (activePoll) {
        const existingVotes = await api(
          `/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(`poll = '${activePoll.id}'`)}&perPage=1`,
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

      const existingPins = await api(
        `/api/collections/chat_pins/records?filter=${encodeURIComponent(`room = '${roomId}'`)}&perPage=1`,
        'GET',
        token,
      )
      if (!existingPins.items || existingPins.items.length === 0) {
        try {
          const pinAu = authors[0]
          const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
          const eventAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString()
          await api('/api/collections/chat_pins/records', 'POST', token, {
            room: roomId,
            pilgrimage: pgId,
            group,
            room_type: roomType,
            dm_participants: [],
            kind: 'announcement',
            title: isGroup ? 'Zbiórka grupy' : 'Ogłoszenie pielgrzymkowe',
            body: isGroup
              ? 'Zbiórka przy głównym krzyżu 15 minut przed wymarszem.'
              : 'Aktualny plan trasy, modlitwy i komunikaty organizacyjne są dostępne także offline.',
            author: pinAu.id,
            author_name: pinAu.name,
            expires_at: expiresAt,
            event_at: eventAt,
          })
        } catch {
          /* ignore */
        }
      }

      const existingReplies = await api(
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room = '${roomId}' && reply_to != ''`)}&perPage=1`,
        'GET',
        token,
      )
      if (!existingReplies.items || existingReplies.items.length === 0) {
        try {
          const baseList = await api(
            `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room = '${roomId}' && type = 'text'`)}&sort=created&perPage=1`,
            'GET',
            token,
          )
          const baseMsg = baseList.items && baseList.items[0]
          if (baseMsg) {
            const replyAu = authors[1 % authors.length]
            await api('/api/collections/chat_messages/records', 'POST', token, {
              room: roomId,
              author: replyAu.id,
              author_name: replyAu.name,
              body: '@all Potwierdzam — do zobaczenia na miejscu zbiórki!',
              type: 'text',
              attachments: [],
              link_urls: [],
              poll: '',
              pilgrimage: pgId,
              group,
              room_type: roomType,
              dm_participants: [],
              reply_to: baseMsg.id,
              reply_preview: String(baseMsg.body || '').slice(0, 140),
              reply_author_name: String(baseMsg.author_name || ''),
              mentions: ['all'],
            })
          }
        } catch {
          /* ignore */
        }
      }
    }
  } catch (err) {
    console.error(
      `[chat-seed] ${pilgrimageRecord.slug || pilgrimageRecord.id}: ${err && err.message ? err.message : err}`,
    )
  }
}

main().catch((err) => {
  console.error(`BŁĄD seeda: ${err.message || err}`)
  process.exit(1)
})

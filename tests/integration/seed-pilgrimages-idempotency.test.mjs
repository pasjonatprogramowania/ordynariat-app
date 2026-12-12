// Idempotencja seed-pilgrimages.mjs + pełne dane wszystkich 4 pielgrzymek
// oraz dostęp demo@user.pl vs dedykowanych użytkowników OTP bez flagi demo.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { ensureTestServer } from './_server.mjs'
import { superToken, loginAs } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8130,
  env: {
    APP_ENV: 'test',
    DEMO_LOGIN_ENABLED: 'true',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})
after(() => cleanup())

const DEMO_EMAIL = ['demo', 'user.pl'].join('@')
const SLUGS = ['pielgrzymka-demo-2026', 'lourdes-2026', 'rzym-2025', 'jasna-gora-2026']
const COLLECTIONS = [
  'pilgrimages',
  'groups',
  'participants',
  'plan_days',
  'events',
  'map_points',
  'map_routes',
  'news',
  'people',
  'pilgrimage_documents',
  'drive_links',
  'recording_categories',
  'recordings',
  'songs',
  'prayers',
  'chat_rooms',
  'chat_messages',
  'chat_reactions',
  'chat_polls',
  'chat_pins',
  'chat_attendance_checks',
  'chat_attendance_entries',
  'chat_mention_groups',
  'chat_room_prefs',
  'favorites',
  'user_points',
  'access_logs',
  'data_requests',
  'feedback_settings',
  'feedback',
]

function runSeed(script) {
  return execFileSync('node', [script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PB_URL: base,
      PB_ADMIN_EMAIL: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
      PB_ADMIN_PASSWORD: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
    },
  })
}

async function api(path, token, opts = {}) {
  const r = await fetch(`${base}${path}`, {
    method: opts.method || 'GET',
    headers: {
      ...(token ? { Authorization: token } : {}),
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}

async function snapshotCounts(su) {
  const out = {}
  for (const col of COLLECTIONS) {
    const res = await api(`/api/collections/${col}/records?perPage=1`, su)
    assert.equal(res.status, 200, `count ${col}: ${res.status}`)
    out[col] = res.body.totalItems
  }
  return out
}

test('seed-pilgrimages — zasiewa bogate, unikalne dane dla wszystkich 4 pielgrzymek i jest idempotentny', async () => {
  const baseOut = runSeed('apps/api/seed/seed.mjs')
  assert.match(baseOut, /OK: seed zakończony/)

  const out1 = runSeed('apps/api/seed/seed-pilgrimages.mjs')
  assert.match(out1, /OK: seed pielgrzymek zakończony/)

  const su = await superToken(base)
  const firstCounts = await snapshotCounts(su)

  assert.equal(firstCounts.pilgrimages, 4, 'oczekiwano 4 pielgrzymek')
  assert.ok(firstCounts.groups >= 16)
  assert.ok(firstCounts.participants >= 40)
  assert.ok(firstCounts.plan_days >= 12)
  assert.ok(firstCounts.events >= 40)
  assert.ok(firstCounts.map_points >= 60)
  assert.ok(firstCounts.map_routes >= 16)
  assert.ok(firstCounts.news >= 32)
  assert.ok(firstCounts.people >= 32)
  assert.ok(firstCounts.pilgrimage_documents >= 24)
  assert.ok(firstCounts.drive_links >= 24)
  assert.ok(firstCounts.recording_categories >= 12)
  assert.ok(firstCounts.recordings >= 45)
  assert.ok(firstCounts.songs >= 45)
  assert.ok(firstCounts.prayers >= 24)
  assert.ok(firstCounts.chat_rooms >= 12)
  assert.ok(firstCounts.chat_messages >= 60)
  assert.ok(firstCounts.chat_reactions >= 16)
  assert.ok(firstCounts.chat_polls >= 4)
  assert.ok(firstCounts.chat_pins >= 8)
  assert.ok(firstCounts.chat_attendance_checks >= 8)
  assert.ok(firstCounts.chat_attendance_entries >= 16)
  assert.ok(firstCounts.chat_mention_groups >= 8)
  assert.ok(firstCounts.chat_room_prefs >= 8)
  assert.ok(firstCounts.favorites >= 20)
  assert.ok(firstCounts.user_points >= 12)
  assert.ok(firstCounts.access_logs >= 4)
  assert.ok(firstCounts.data_requests >= 2)
  assert.ok(firstCounts.feedback_settings >= 1)
  assert.ok(firstCounts.feedback >= 8)

  const pilRes = await api('/api/collections/pilgrimages/records?perPage=50', su)
  const pilgrimages = pilRes.body.items
  const bySlug = new Map(pilgrimages.map((p) => [p.slug, p]))
  for (const slug of SLUGS) {
    const p = bySlug.get(slug)
    assert.ok(p, `brak pielgrzymki ${slug}`)
    assert.ok(p.hero_image, `${slug}: brak hero_image`)
    assert.ok(p.ical_token, `${slug}: brak ical_token`)
  }

  // Sprawdź faktyczny transfer PNG hero_image.
  const firstPil = bySlug.get(SLUGS[0])
  const heroResp = await fetch(`${base}/api/files/pilgrimages/${firstPil.id}/${firstPil.hero_image}`)
  assert.equal(heroResp.status, 200, 'hero_image HTTP 200')
  assert.match(heroResp.headers.get('content-type') || '', /image\/png/)

  // Sprawdź unikalne dane per pielgrzymka w każdej kolekcji zakładki panelu oraz bogate pola.
  const firstNewsTitles = new Set()
  const perSlugCols = [
    'groups',
    'participants',
    'plan_days',
    'events',
    'map_points',
    'map_routes',
    'news',
    'people',
    'pilgrimage_documents',
    'drive_links',
    'recording_categories',
    'chat_rooms',
    'favorites',
    'user_points',
  ]
  for (const slug of SLUGS) {
    const pid = bySlug.get(slug).id
    for (const col of perSlugCols) {
      const f = encodeURIComponent(`pilgrimage='${pid}'`)
      const r = await api(`/api/collections/${col}/records?filter=${f}&perPage=50`, su)
      assert.equal(r.status, 200, `${col} ${slug}`)
      assert.ok(r.body.totalItems >= 1, `${slug} nie ma rekordów w ${col}`)
      if (col === 'news' && r.body.items[0]) {
        firstNewsTitles.add(r.body.items[0].title)
        assert.ok(r.body.items[0].image, `${slug}: aktualność bez zdjęcia`)
        assert.ok(r.body.items[0].link_url, `${slug}: aktualność bez link_url`)
      }
      if (col === 'events' && r.body.items[0]) {
        const ev = r.body.items[0]
        assert.ok(Array.isArray(ev.tips) && ev.tips.length >= 2, `${slug}: event.tips nie jest tablicą`)
        assert.ok(ev.contact_name, `${slug}: event bez kontaktu`)
        assert.equal(typeof ev.lat, 'number', `${slug}: event bez lat`)
      }
      if (col === 'chat_rooms') {
        assert.ok(
          r.body.items.some((room) => room.room_type === 'direct'),
          `${slug}: brak pokoju DM`,
        )
      }
    }
    const msgsRes = await api(
      `/api/collections/chat_messages/records?filter=${encodeURIComponent(`pilgrimage='${pid}'`)}&perPage=100`,
      su,
    )
    assert.ok(
      msgsRes.body.items.some((m) => m.type === 'image'),
      `${slug}: brak wiadomości ze zdjęciem`,
    )
    assert.ok(
      msgsRes.body.items.some((m) => m.type === 'file'),
      `${slug}: brak wiadomości z plikiem PDF`,
    )
    assert.ok(
      msgsRes.body.items.some((m) => Array.isArray(m.link_urls) && m.link_urls.length > 0),
      `${slug}: brak wiadomości z link_urls`,
    )
    assert.ok(
      msgsRes.body.items.some((m) => m.system_kind === 'attendance'),
      `${slug}: brak karty obecności w czacie`,
    )
    const songsRes = await api(
      `/api/collections/songs/records?filter=${encodeURIComponent(`pilgrimage='${pid}'`)}&perPage=60`,
      su,
    )
    assert.ok(
      songsRes.body.items.filter((s) => s.is_published && s.youtube_url).length >= 5,
      `${slug}: za mało opublikowanych pieśni z youtube_url`,
    )
  }
  assert.equal(firstNewsTitles.size, 4, 'każda pielgrzymka powinna mieć własne aktualności')

  // Drugie uruchomienie musi być w 100% idempotentne.
  const out2 = runSeed('apps/api/seed/seed-pilgrimages.mjs')
  assert.match(out2, /OK: seed pielgrzymek zakończony/)
  const secondCounts = await snapshotCounts(su)
  assert.deepEqual(secondCounts, firstCounts)
})

test('demo@user.pl widzi wszystkie 4 pielgrzymki, a zwykły użytkownik OTP widzi wyłącznie swoją', async () => {
  const su = await superToken(base)
  const pilRes = await api('/api/collections/pilgrimages/records?perPage=50', su)
  const bySlug = new Map(pilRes.body.items.map((p) => [p.slug, p]))

  // 1. Demo user przez endpoint demo-login.
  const demoLogin = await api('/api/ordynariat/demo-login', null, {
    method: 'POST',
    body: { email: DEMO_EMAIL, code: '12345' },
  })
  assert.equal(demoLogin.status, 200, JSON.stringify(demoLogin.body))
  const demoToken = demoLogin.body.token
  assert.ok(demoToken)

  const demoCols = [
    'plan_days',
    'news',
    'pilgrimage_documents',
    'drive_links',
    'recording_categories',
    'chat_rooms',
  ]
  for (const slug of SLUGS) {
    const pid = bySlug.get(slug).id
    for (const col of demoCols) {
      const f = encodeURIComponent(`pilgrimage='${pid}'`)
      const r = await api(`/api/collections/${col}/records?filter=${f}&perPage=10`, demoToken)
      assert.equal(r.status, 200, `demo read ${col} ${slug}`)
      assert.ok(r.body.totalItems >= 1, `demo nie widzi ${col} dla ${slug}`)
    }
  }

  // 2. Zwykli użytkownicy OTP bez flagi demo_all_pilgrimages.
  const { token: lourdesToken } = await loginAs(base, 'pielgrzym.lourdes@example.com')
  const { token: jgToken } = await loginAs(base, 'pielgrzym.jasnagora@example.com')

  const lourdesId = bySlug.get('lourdes-2026').id
  const jgId = bySlug.get('jasna-gora-2026').id

  const checkOwnAndIsolation = async (token, ownId, otherId, label) => {
    for (const col of [
      'plan_days',
      'news',
      'pilgrimage_documents',
      'drive_links',
      'recording_categories',
      'chat_rooms',
    ]) {
      const own = await api(
        `/api/collections/${col}/records?filter=${encodeURIComponent(`pilgrimage='${ownId}'`)}&perPage=10`,
        token,
      )
      assert.equal(own.status, 200, `${label} own ${col}`)
      assert.ok(own.body.totalItems >= 1, `${label} nie widzi własnego ${col}`)

      const other = await api(
        `/api/collections/${col}/records?filter=${encodeURIComponent(`pilgrimage='${otherId}'`)}&perPage=10`,
        token,
      )
      assert.equal(other.status, 200)
      assert.equal(other.body.totalItems, 0, `${label} nie powinien widzieć cudzego ${col}`)
    }
    const ownPart = await api(
      `/api/collections/participants/records?filter=${encodeURIComponent(`pilgrimage='${ownId}'`)}&perPage=10`,
      token,
    )
    assert.equal(ownPart.status, 200)
    assert.ok(ownPart.body.totalItems >= 1, `${label} nie widzi własnego zgłoszenia`)

    const otherPart = await api(
      `/api/collections/participants/records?filter=${encodeURIComponent(`pilgrimage='${otherId}'`)}&perPage=10`,
      token,
    )
    assert.equal(otherPart.status, 200)
    assert.equal(otherPart.body.totalItems, 0, `${label} widzi cudzego uczestnika`)
  }

  await checkOwnAndIsolation(lourdesToken, lourdesId, jgId, 'lourdes')
  await checkOwnAndIsolation(jgToken, jgId, lourdesId, 'jasna-gora')
})

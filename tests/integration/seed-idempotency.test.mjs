// B-12: idempotencja seeda + brak danych osobowych + konwersja czasu i odległości.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { ensureTestServer } from './_server.mjs'
import { superToken } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8097, env: { APP_ENV: 'test' } })
after(() => cleanup())

function seed(extraEnv = {}) {
  return execFileSync('node', ['apps/api/seed/seed.mjs'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PB_URL: base,
      PB_ADMIN_EMAIL: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
      PB_ADMIN_PASSWORD: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
      ...extraEnv,
    },
  })
}

async function counts() {
  const t = await superToken(base)
  const out = {}
  for (const c of ['pilgrimages', 'groups', 'songs', 'prayers', 'plan_days', 'events', 'map_points']) {
    const r = await fetch(`${base}/api/collections/${c}/records?perPage=1`, {
      headers: { Authorization: t },
    })
    assert.equal(r.status, 200)
    out[c] = (await r.json()).totalItems
  }
  return out
}

test('seed — pierwsze uruchomienie tworzy oczekiwane liczby (B-12)', () => {
  const out = seed()
  assert.match(out, /OK: seed zakończony/)
  return counts().then((c) => {
    assert.deepEqual(c, {
      pilgrimages: 1,
      groups: 3,
      songs: 35,
      prayers: 5,
      plan_days: 1,
      events: 6,
      map_points: 3,
    })
  })
})

test('seed — treści demonstracyjne są nieopublikowane i oznaczone unknown (ADR-0018)', async () => {
  seed()
  const t = await superToken(base)
  const songs = await (
    await fetch(`${base}/api/collections/songs/records?perPage=200`, {
      headers: { Authorization: t },
    })
  ).json()
  for (const slug of ['barka', 'czarna-madonna', 'boze-cos-polske', 'jezus-sila', 'abba-ojcze']) {
    const item = songs.items.find((s) => s.slug === slug)
    assert.ok(item, `brak pieśni ${slug}`)
    assert.equal(item.license_status, 'unknown', `${slug}: licencja nieunknown`)
    assert.equal(item.is_published, false, `${slug}: rekord opublikowany`)
  }
  const prayers = await (
    await fetch(`${base}/api/collections/prayers/records?perPage=200`, {
      headers: { Authorization: t },
    })
  ).json()
  for (const item of prayers.items) {
    if (item.license_status === 'unknown') {
      assert.equal(item.is_published, false, `${item.slug}: modlitwa unknown opublikowana`)
    }
  }
})

test('seed — drugie i trzecie uruchomienie nie zmienia liczb (B-12)', async () => {
  seed()
  const before = await counts()
  seed()
  assert.deepEqual(await counts(), before)
})

test('seed na istniejącej bazie z anulowanym duplikatem uczestnika przechodzi (#582 A)', async () => {
  seed()
  const t = await superToken(base)
  const participants = async (statusFilter) => {
    const f = encodeURIComponent(
      `email = 'jan.przykladowy@example.com'${statusFilter ? " && status != 'cancelled'" : ''}`,
    )
    const r = await fetch(`${base}/api/collections/participants/records?perPage=10&filter=${f}`, {
      headers: { Authorization: t },
    })
    assert.equal(r.status, 200)
    return (await r.json()).items
  }
  const active = (await participants(true))[0]
  assert.ok(active, 'seed powinien założyć aktywnego uczestnika jan.przykladowy')

  // Historyczny, anulowany wiersz tej samej osoby (np. po anulowaniu zgłoszenia w e2e).
  const created = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { Authorization: t, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pilgrimage: active.pilgrimage,
      email: active.email,
      first_name: 'Jan',
      last_name: 'Historyczny',
      phone: '+48 000 000 000',
      status: 'cancelled',
    }),
  })
  assert.equal(created.status, 200, await created.text())

  // Ponowny seed nie może wywrócić się na unikalnym indeksie aktywnych zgłoszeń
  // próbą reaktywacji anulowanego duplikatu.
  const out = seed()
  assert.match(out, /OK: seed zakończony/)
  assert.equal((await participants(true)).length, 1, 'aktywny uczestnik ma pozostać jeden')
})

test('seed — konwersja czasu PL→UTC i odległości (B-12)', async () => {
  const t = await superToken(base)
  const ev = await (
    await fetch(`${base}/api/collections/events/records?filter=${encodeURIComponent("slug='pobudka'")}`, {
      headers: { Authorization: t },
    })
  ).json()
  assert.equal(Date.parse(ev.items[0].starts_at), Date.parse('2026-08-15T04:00:00.000Z'))
  const mp = await (
    await fetch(
      `${base}/api/collections/map_points/records?filter=${encodeURIComponent("name='Kościół Garnizonowy'")}`,
      { headers: { Authorization: t } },
    )
  ).json()
  assert.equal(mp.items[0].distance_km, 2.4)
  assert.equal(typeof mp.items[0].distance_km, 'number')
})

test('seed — zakłada 3 konta demo czatu z role=user oraz 3 głosy na ankietę', async () => {
  const t = await superToken(base)
  for (const [email, expectedName] of [
    ['chat.anna@example.com', 'Anna Kowalska'],
    ['chat.jan@example.com', 'Jan Nowak'],
    ['chat.piotr@example.com', 'Piotr Zieliński'],
  ]) {
    const res = await fetch(
      `${base}/api/collections/users/records?filter=${encodeURIComponent(`email = '${email}'`)}&perPage=1`,
      { headers: { Authorization: t } },
    )
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.items.length, 1, `brak konta demo czatu ${email}`)
    assert.equal(body.items[0].role, 'user', `konto ${email} powinno mieć role=user`)
    assert.equal(body.items[0].name, expectedName)
  }

  const msgs = await (
    await fetch(`${base}/api/collections/chat_messages/records?perPage=50`, {
      headers: { Authorization: t },
    })
  ).json()
  const authors = new Set(msgs.items.map((m) => m.author_name))
  assert.ok(authors.has('Anna Kowalska'), 'brak wiadomości Anny Kowalskiej')
  assert.ok(authors.has('Jan Nowak'), 'brak wiadomości Jana Nowaka')
  assert.ok(authors.has('Piotr Zieliński'), 'brak wiadomości Piotra Zielińskiego')

  const polls = await (
    await fetch(`${base}/api/collections/chat_polls/records?perPage=10`, {
      headers: { Authorization: t },
    })
  ).json()
  assert.ok(polls.items.length >= 1, 'brak zasadzonych ankiet')
  const firstPoll = polls.items[0]
  const votes = await (
    await fetch(
      `${base}/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(`poll = '${firstPoll.id}'`)}&perPage=10`,
      { headers: { Authorization: t } },
    )
  ).json()
  assert.equal(votes.items.length, 3, 'ankieta z seeda powinna mieć 3 głosy demo')
})

test('seed NEGATYWNY — brak danych osobowych i PESEL-i (B-12)', async () => {
  const t = await superToken(base)
  const dump = []
  for (const c of [
    'pilgrimages',
    'groups',
    'songs',
    'prayers',
    'plan_days',
    'events',
    'map_points',
    'users',
    'participants',
  ]) {
    const r = await fetch(`${base}/api/collections/${c}/records?perPage=200`, {
      headers: { Authorization: t },
    })
    dump.push(JSON.stringify(await r.json()))
  }
  const all = dump.join(' ')
  const emails = (all.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []).filter(
    (email) => !['demo@user.pl', 'demo@admin.pl', 'demo@opiekun.pl'].includes(email.toLowerCase()),
  )
  assert.deepEqual([...new Set(emails.map((e) => e.split('@')[1]))], ['example.com'])
  assert.ok(!/\b\d{11}\b/.test(all.replace(/"[0-9a-f]{15}"/g, '')), 'brak PESEL-i (11 cyfr)')
})

test('seed NEGATYWNY — zatrzymany serwer to kod 1 bez sekretów (B-12)', () => {
  let code = 0
  let out = ''
  try {
    seed({
      PB_URL: 'http://127.0.0.1:9',
      PB_ADMIN_EMAIL: 'adm@example.com',
      PB_ADMIN_PASSWORD: 'sekret-tajny-123',
    })
  } catch (err) {
    code = err.status
    out = String(err.stdout || '') + String(err.stderr || '')
  }
  assert.equal(code, 1)
  assert.ok(!out.includes('sekret-tajny-123'), 'komunikat bez hasła')
})

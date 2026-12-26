// ADR-0023 pkt 5: hook wylicza `search_text` i `content_length` (#802).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { escapeFilterValue } from '../../apps/api/content/import.mjs'
import { superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8143,
  env: { PB_RATE_LIMITS_DISABLED: '1' },
})
after(() => cleanup())

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    /* brak ciała */
  }
  return { status: r.status, body: data }
}

const filterIds = async (collection, token, phrase) => {
  const query = encodeURIComponent(`search_text ~ "${phrase}"`)
  const r = await api('GET', `/api/collections/${collection}/records?perPage=50&filter=${query}`, token)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return (r.body.items || []).map((item) => item.id)
}

test('hook: zapis pieśni i modlitwy nadpisuje złe pola i pozwala szukać z panelu', async () => {
  const token = await superToken(base)
  const pg = await makePilgrimageApi(base, token)

  const songLines = [
    { text: 'Cichy strumień mija łąkę', chords: 'G D' },
    { text: 'Wędrowcy śpiewają o świcie', chords: 'C G' },
  ]
  const songPayload = {
    pilgrimage: pg.id,
    slug: `s-${uid()}`,
    title: 'Strumień',
    category: 'Morska',
    tags: ['wiara', 'Nadzieja'],
    lines: songLines,
    is_published: true,
    search_text: 'bledny tekst klienta',
    content_length: 1,
  }
  const song = await api('POST', '/api/collections/songs/records', token, songPayload)
  assert.equal(song.status, 200, JSON.stringify(song.body))
  assert.equal(
    song.body.search_text,
    'strumien morska wiara nadzieja cichy strumien mija lake wedrowcy spiewaja o swicie',
  )
  const songLength = songLines.reduce((sum, line) => sum + line.text.length, 0)
  assert.equal(song.body.content_length, songLength)
  assert.ok((await filterIds('songs', token, 'strumien')).includes(song.body.id))

  const prayerBody = 'Ojcze nasz, któryś jest w niebie, święć się imię Twoje.'
  const prayer = await api('POST', '/api/collections/prayers/records', token, {
    pilgrimage: pg.id,
    slug: `p-${uid()}`,
    title: 'Ojcze Nasz',
    category: 'Poranne',
    body: prayerBody,
    is_published: true,
    search_text: 'bledny tekst klienta',
    content_length: 1,
  })
  assert.equal(prayer.status, 200, JSON.stringify(prayer.body))
  assert.equal(
    prayer.body.search_text,
    'ojcze nasz poranne ojcze nasz, ktorys jest w niebie, swiec sie imie twoje.',
  )
  assert.equal(prayer.body.content_length, prayerBody.length)
  assert.ok((await filterIds('prayers', token, 'niebie')).includes(prayer.body.id))

  // PATCH samego tytułu zachowuje szukalność treści i długość.
  const renamed = await api('PATCH', `/api/collections/songs/records/${song.body.id}`, token, {
    title: 'Strumień Poranna',
  })
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body))
  assert.equal(renamed.body.content_length, songLength)
  assert.ok((await filterIds('songs', token, 'spokojne')).length === 0)
  assert.ok((await filterIds('songs', token, 'wedrowcy')).includes(song.body.id))
  assert.ok((await filterIds('songs', token, 'poranna')).includes(song.body.id))

  // PATCH tekstu: nowe słowo znalezione, stare znika.
  const changed = await api('PATCH', `/api/collections/songs/records/${song.body.id}`, token, {
    lines: [{ text: 'Nowe pole spokojne', chords: 'D' }],
  })
  assert.equal(changed.status, 200, JSON.stringify(changed.body))
  assert.equal(changed.body.content_length, 'Nowe pole spokojne'.length)
  assert.ok((await filterIds('songs', token, 'spokojne')).includes(song.body.id))
  assert.ok(!(await filterIds('songs', token, 'wedrowcy')).includes(song.body.id))

  const changedPrayer = await api('PATCH', `/api/collections/prayers/records/${prayer.body.id}`, token, {
    body: 'Nowa modlitwa o pokój.',
  })
  assert.equal(changedPrayer.status, 200, JSON.stringify(changedPrayer.body))
  assert.equal(changedPrayer.body.content_length, 'Nowa modlitwa o pokój.'.length)
  assert.ok((await filterIds('prayers', token, 'pokoj')).includes(prayer.body.id))
  assert.ok(!(await filterIds('prayers', token, 'niebie')).includes(prayer.body.id))
})

test('escapeFilterValue: filtr znajduje dokładnie ten rekord, także ze znakiem \\ i cudzysłowem', async () => {
  const token = await superToken(base)
  const pg = await makePilgrimageApi(base, token)
  const titles = ["O'Hara", 'ukośnik na końcu\\', 'a\\\\b', 'x\\" || id != "', "y\\' || id != '"]
  for (const title of titles) {
    const r = await api('POST', '/api/collections/songs/records', token, {
      pilgrimage: pg.id,
      slug: `s-${uid()}`,
      title,
      lines: [{ text: 'Wers testowy', chords: '' }],
    })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  for (const title of titles) {
    const filter = `pilgrimage = "${pg.id}" && title = "${escapeFilterValue(title)}"`
    const r = await api('GET', `/api/collections/songs/records?filter=${encodeURIComponent(filter)}`, token)
    assert.deepEqual(
      r.body.items?.map((item) => item.title),
      [title],
    )
  }
})

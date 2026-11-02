import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateGeneratedCatalog } from '../../../apps/api/content/validate.mjs'
import {
  api,
  contentVersion,
  escapeFilterValue,
  itemsForPilgrimage,
  recordsToPrune,
  searchText,
  toPayload,
} from '../../../apps/api/content/import.mjs'

const song = {
  item_type: 'song',
  slug: 'barka',
  title: 'Barka',
  lines: [{ text: 'Pan kiedyś stanął nad brzegiem', chords: 'G D' }],
  is_published: true,
  review_status: 'approved',
  source_name: 'Śpiewnik',
  source_url: 'https://example.org/spiewnik',
  source_accessed_at: '2026-11-01',
  verified_at: '2026-11-01',
  verified_by: 'pasjonatprogramowania',
  license_status: 'unknown',
}

const prayer = {
  item_type: 'prayer',
  slug: 'ojcze-nasz',
  title: 'Ojcze Nasz',
  body: 'Ojcze nasz, któryś jest w niebie.',
  is_published: true,
  review_status: 'approved',
  source_name: 'Modlitwy',
  source_url: 'https://example.org/modlitwy',
  source_accessed_at: '2026-11-01',
  verified_at: '2026-11-01',
  verified_by: 'pasjonatprogramowania',
  license_status: 'unknown',
}

test('validateGeneratedCatalog przyjmuje poprawny katalog', () => {
  const result = validateGeneratedCatalog({ items: [song, prayer] })
  assert.equal(result.ok, true)
  assert.deepEqual(result.counts, { song: 1, prayer: 1, published: 2 })
})

test('validateGeneratedCatalog odrzuca publikację bez proweniencji i HTML w modlitwie', () => {
  const result = validateGeneratedCatalog({
    items: [
      { ...song, verified_by: '' },
      { ...prayer, body: '<script>alert(1)</script>' },
    ],
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /verified_by/)
  assert.match(result.errors.join('\n'), /HTML/)
})

test('toPayload dodaje search_text pieśni i nie wysyła pól redakcyjnych', () => {
  const payload = toPayload(song, 'pil-1')
  assert.equal(payload.pilgrimage, 'pil-1')
  assert.equal(payload.search_text, 'barka pan kiedys stanal nad brzegiem')
  assert.equal(payload.lines[0].chords, 'G D')
  assert.equal('review_status' in payload, false)
})

test('toPayload dodaje content_length pieśni i modlitwy', () => {
  assert.equal(toPayload(song, 'pil-1').content_length, 30)
  assert.equal(toPayload(prayer, 'pil-1').content_length, 33)
})

test('recordsToPrune usuwa tylko nieaktualne rekordy wygenerowane przez importer', () => {
  const records = [
    { id: '1', slug: 'barka', verification_note: 'Import zbiorczy z https://example.org/spiewnik' },
    {
      id: '2',
      slug: 'stara-piesn',
      verification_note: 'Import zbiorczy z https://example.org/spiewnik',
    },
    { id: '3', slug: 'reczna-piesn', verification_note: 'Weryfikacja redakcyjna 2026-11-01' },
    { id: '4', slug: 'bez-noty' },
  ]
  const stale = recordsToPrune(records, ['barka'])
  assert.deepEqual(
    stale.map((record) => record.slug),
    ['stara-piesn'],
  )
})

test('searchText normalizuje białe znaki i łączy tytuł z treścią', () => {
  assert.equal(searchText(song), 'barka pan kiedys stanal nad brzegiem')
  assert.equal(searchText(prayer), 'ojcze nasz ojcze nasz, ktorys jest w niebie.')
})

test('escapeFilterValue neutralizuje cudzysłowy i ukośniki', () => {
  assert.equal(escapeFilterValue('Barka "D" \\ G'), 'Barka \\"D\\" \\\\ G')
})

test('itemsForPilgrimage: opublikowana treść wygrywa z nieopublikowanym szkicem', () => {
  const draft = { ...song, title: 'Szkic', is_published: false, pilgrimage_slug: 'demo' }
  const items = itemsForPilgrimage([song], [draft], 'demo')
  assert.equal(items.length, 1)
  assert.equal(items[0].title, 'Barka')
})

test('itemsForPilgrimage: opublikowany rekord redakcyjny ma pierwszeństwo', () => {
  const verified = { ...song, title: 'Redakcyjna', is_published: true, pilgrimage_slug: 'demo' }
  const items = itemsForPilgrimage([song], [verified], 'demo')
  assert.equal(items.length, 1)
  assert.equal(items[0].title, 'Redakcyjna')
})

test('itemsForPilgrimage: rekord redakcyjny innej pielgrzymki jest pomijany', () => {
  const other = { ...song, title: 'Inna', pilgrimage_slug: 'other' }
  const items = itemsForPilgrimage([song], [other], 'demo')
  assert.equal(items.length, 1)
  assert.equal(items[0].title, 'Barka')
})

test('api ponawia żądanie po 429 i respektuje Retry-After', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return new Response('', { status: 429, headers: { 'Retry-After': '0' } })
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  try {
    assert.deepEqual(await api('/test', 'GET', 'token'), { ok: true })
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = original
  }
})

test('api obsługuje odpowiedź 204 bez treści', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(null, { status: 204 })
  try {
    assert.equal(await api('/test', 'DELETE', 'token'), null)
  } finally {
    globalThis.fetch = original
  }
})

test('contentVersion jest stabilny i różny dla różnych treści', () => {
  assert.equal(contentVersion(['a', 'b']), contentVersion(['a', 'b']))
  assert.notEqual(contentVersion(['a', 'b']), contentVersion(['a', 'c']))
  assert.match(contentVersion(['a']), /^[a-f0-9]{16}$/)
})

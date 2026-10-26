import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadChordDictionary, validateCatalog } from '../../scripts/content-validate.mjs'

const chords = new Set(['D', 'G', 'A', 'C', 'E', 'e', 'a', 'd', 'h', 'F'])

const provenance = {
  author_text: 'Autor testowy',
  author_music: 'melodia tradycyjna',
  translator: '',
  arrangement: '',
  death_dates: 'tekst: Autor testowy (zm. 1900); melodia: tradycyjna (wyd. 1900)',
  source_name: 'Testowe źródło',
  source_url: 'https://example.org/zrodlo',
  source_page: 's. 1',
  source_accessed_at: '2026-10-25',
  second_source_name: '',
  second_source_url: '',
  license_status: 'public_domain',
  license_code: '',
  license_url: '',
  attribution: 'Autor testowy',
  verified_at: '2026-10-25',
  verified_by: 'recenzent@example.org',
  verification_note: 'Tekst porównany z drugim źródłem.',
}

const song = (extra = {}) => ({
  item_type: 'song',
  pilgrimage_slug: 'test',
  slug: 'testowa-piesn',
  title: 'Testowa pieśń',
  category: 'Test',
  tags: [],
  ...provenance,
  review_status: 'approved',
  is_published: false,
  sort_order: 0,
  lines: [
    { text: 'Pierwsza linia', chords: 'D G' },
    { text: '', chords: '' },
    { text: 'Druga linia', chords: 'A' },
  ],
  ...extra,
})

const prayer = (extra = {}) => ({
  item_type: 'prayer',
  pilgrimage_slug: 'test',
  slug: 'testowa-modlitwa',
  title: 'Testowa modlitwa',
  category: 'Test',
  subtitle: '',
  ...provenance,
  review_status: 'approved',
  is_published: false,
  sort_order: 0,
  body: 'Panie, przyjmij tę modlitwę.',
  ...extra,
})

const catalog = (...items) => ({ version: 1, items })

test('content-validate: minimalny poprawny katalog przechodzi', () => {
  const result = validateCatalog(catalog(prayer()), { chordDictionary: chords })
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.equal(result.counts.prayer, 1)
})

test('content-validate: poprawna nieopublikowana pieśń przechodzi', () => {
  const result = validateCatalog(catalog(song()), { chordDictionary: chords })
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.equal(result.counts.song, 1)
})

test('content-validate: NEGATYWNY brak źródła przy publikacji', () => {
  const result = validateCatalog(catalog(song({ is_published: true, source_name: '' })), {
    chordDictionary: chords,
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /source_name/)
})

test('content-validate: NEGATYWNY unknown przy publikacji', () => {
  const result = validateCatalog(catalog(song({ is_published: true, license_status: 'unknown' })), {
    chordDictionary: chords,
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /license_status/)
})

test('content-validate: NEGATYWNY public_domain bez dat śmierci', () => {
  const result = validateCatalog(catalog(song({ is_published: true, death_dates: '' })), {
    chordDictionary: chords,
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /death_dates/)
})

test('content-validate: NEGATYWNY CC bez attribution i license_url', () => {
  const result = validateCatalog(
    catalog(song({ is_published: true, license_status: 'cc_by', attribution: '', license_url: '' })),
    { chordDictionary: chords },
  )
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /attribution/)
  assert.match(result.errors.join('\n'), /license_url/)
})

test('content-validate: NEGATYWNY HTML w modlitwie', () => {
  const result = validateCatalog(catalog(prayer({ body: 'Modlitwa <script>alert(1)</script>' })), {
    chordDictionary: chords,
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /HTML/)
})

test('content-validate: NEGATYWNY duplikat klucza', () => {
  const result = validateCatalog(catalog(song(), song()), { chordDictionary: chords })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /duplikat/)
})

test('content-validate: NEGATYWNY nieznany akord', () => {
  const result = validateCatalog(catalog(song({ lines: [{ text: 'Linia', chords: 'C#m7' }] })), {
    chordDictionary: chords,
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /C#m7/)
})

test('content-validate: OSTRZEŻENIE publikacja bez akordów w wersie', () => {
  const result = validateCatalog(
    catalog(song({ is_published: true, lines: [{ text: 'Linia', chords: '' }] })),
    { chordDictionary: chords },
  )
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.match(result.warnings.join('\n'), /bez akordów/)
})

test('content-validate: prawdziwy katalog przechodzi', () => {
  const real = JSON.parse(readFileSync('apps/api/content/catalog.json', 'utf8'))
  const result = validateCatalog(real, { chordDictionary: loadChordDictionary() })
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('content-validate: katalog ma 30 opublikowanych pieśni PD i zero unknown', () => {
  const real = JSON.parse(readFileSync('apps/api/content/catalog.json', 'utf8'))
  const pdSongs = real.items.filter(
    (item) => item.item_type === 'song' && item.license_status === 'public_domain',
  )
  const published = real.items.filter((item) => item.is_published === true)
  const unknownPublished = real.items.filter(
    (item) => item.is_published === true && item.license_status === 'unknown',
  )
  assert.equal(pdSongs.length, 30)
  assert.equal(published.length, 30)
  assert.equal(unknownPublished.length, 0)
})

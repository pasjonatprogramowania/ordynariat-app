import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCatalog,
  parsePrayers,
  parseSongs,
  sanitizeContactData,
  sanitizePrayerSource,
  slugify,
} from '../../../scripts/content-build.mjs'

const SONGS_MD = `# Pieśni katolickie z akordami

Źródło: https://spiewnik.wywrota.pl/piosenki-religijne
Pieśni: 2

## Barka

\`\`\`
        G          D
Pan kiedyś stanął nad brzegiem,
       e            C
Szukał ludzi gotowych pójść za Nim.

D          G
O Panie, to Ty na mnie spojrzałeś,
\`\`\`

## "Potrzeba serc"

\`\`\`
D    A
Potrzeba serc,
\`\`\`
`

const PRAYERS_MD = `# Modlitwy katolickie

Źródło: https://adonai.pl/modlitwy/
Modlitwy: 2

## Ojcze Nasz

Ojcze nasz, któryś jest w niebie,
święć się imię Twoje.

Bądź wola Twoja.

            Wasze komentarze:

jan: 01.02.2024, 10:00

Bardzo dobra modlitwa.

## Akt zawierzenia

Boże, zawierzam Ci swoje życie.
Amen.

Autor:

Treść:

Poprzednia[ Powrót ]Następna
`

test('slugify usuwa polskie znaki i znaki interpunkcyjne', () => {
  assert.equal(slugify('"Boże mój Drogi..."'), 'boze-moj-drogi')
  assert.equal(slugify('Akt oddania się Niepokalanemu Poczęciu'), 'akt-oddania-sie-niepokalanemu-poczeciu')
})

test('parseSongs zamienia blok akordów na wersy z akordami', () => {
  const songs = parseSongs(SONGS_MD)
  assert.equal(songs.length, 2)
  assert.equal(songs[0].title, 'Barka')
  assert.deepEqual(songs[0].lines, [
    { text: 'Pan kiedyś stanął nad brzegiem,', chords: 'G D' },
    { text: 'Szukał ludzi gotowych pójść za Nim.', chords: 'e C' },
    { text: '', chords: '' },
    { text: 'O Panie, to Ty na mnie spojrzałeś,', chords: 'D G' },
  ])
  assert.equal(songs[1].title, 'Potrzeba serc')
})

test('parsePrayers odcina komentarze i stopkę serwisu', () => {
  const prayers = parsePrayers(PRAYERS_MD)
  assert.equal(prayers.length, 2)
  assert.equal(prayers[0].title, 'Ojcze Nasz')
  assert.equal(
    prayers[0].body,
    'Ojcze nasz, któryś jest w niebie,\nświęć się imię Twoje.\n\nBądź wola Twoja.',
  )
  assert.equal(prayers[1].body, 'Boże, zawierzam Ci swoje życie.\nAmen.')
})

test('sanitizeContactData zastępuje e-maile i telefony fikcyjnymi', () => {
  assert.equal(
    sanitizeContactData('Napisz na jan.kowalski@example.org lub +48 123 456 789.'),
    'Napisz na kontakt@example.com lub +48 000 000 000.',
  )
})

test('sanitizePrayerSource usuwa komentarze, e-maile i telefony', () => {
  const clean = sanitizePrayerSource(PRAYERS_MD)

  assert.doesNotMatch(clean, /Wasze komentarze|jan:|@|01\.02\.2024/)
  assert.match(clean, /## Ojcze Nasz/)
  assert.match(clean, /Bądź wola Twoja\./)
  assert.match(clean, /## Akt zawierzenia/)
})

test('buildCatalog dodaje proweniencję i publikuje wpisy decyzją właściciela', () => {
  const catalog = buildCatalog({
    songs: parseSongs(SONGS_MD),
    prayers: parsePrayers(PRAYERS_MD),
    accessDate: '2026-11-01',
    verifiedBy: 'pasjonatprogramowania',
  })
  assert.equal(catalog.items.length, 4)
  const song = catalog.items.find((item) => item.title === 'Barka')
  const prayer = catalog.items.find((item) => item.title === 'Ojcze Nasz')
  assert.equal(song.item_type, 'song')
  assert.equal(song.is_published, true)
  assert.equal(song.verified_by, 'pasjonatprogramowania')
  assert.equal(song.verified_at, '2026-11-01')
  assert.equal(song.source_url, 'https://spiewnik.wywrota.pl/piosenki-religijne')
  assert.equal(prayer.item_type, 'prayer')
  assert.equal(prayer.source_url, 'https://adonai.pl/modlitwy/')
  assert.equal(prayer.license_status, 'unknown')
  assert.equal(prayer.review_status, 'approved')
})

test('buildCatalog usuwa duplikaty slugów', () => {
  const catalog = buildCatalog({
    songs: [
      { title: 'Alleluja', lines: [{ text: 'x', chords: '' }] },
      { title: 'Alleluja', lines: [{ text: 'y', chords: '' }] },
    ],
    prayers: [],
    accessDate: '2026-11-01',
    verifiedBy: 'pasjonatprogramowania',
  })
  assert.deepEqual(
    catalog.items.map((item) => item.slug),
    ['alleluja', 'alleluja-2'],
  )
})

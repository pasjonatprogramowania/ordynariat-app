import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCatalog,
  classifyPrayer,
  classifySong,
  cleanTextLine,
  dedupeEntries,
  isArtifactLine,
  isPrayerEntry,
  isPolishPrayer,
  isPolishSong,
  parsePrayers,
  parsePrayersWithReport,
  parseSongs,
  parseSongsWithReport,
  sanitizeContactData,
  sanitizePrayerSource,
  separatePrayerSongs,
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

const MIXED_LANGUAGE_MD = `# Modlitwy katolickie

## Modlitwy codzienne

Boże, dziękuję Ci za ten dzień.
Proszę Cię, prowadź mnie przez życie.

## Modlitwy po łacinie

Pater noster, qui es in caelis, sanctificetur nomen tuum.
Fiat voluntas tua, sicut in caelo et in terra.
Panem nostrum quotidianum da nobis hodie.

## "Ojcze Nasz" w wielu językach

Abbun dbashmayo, netquadash shmokh, titeh malkutock.

Ateunyanpi mahpiya ekta nanke kin; Nicaze kin wakandapi kte.
`

test('cleanTextLine usuwa URL, strzałki i puste nawiasy', () => {
  const report = { title: '', urls: 0, rhythm: 0, arrows: 0, other: 0, removedLines: 0 }
  assert.equal(cleanTextLine('Śpiewaj http://example.org ()', report), 'Śpiewaj')
  assert.equal(report.urls, 1)
  assert.equal(report.other, 1)
  assert.equal(isArtifactLine('Bicie: ↓↑↓↑'), true)
  assert.equal(isArtifactLine('↑↓↑↓'), true)
  assert.equal(isArtifactLine('Śpiewaj Panu'), false)
})

test('parseSongsWithReport usuwa artefakty i raportuje je per pieśń', () => {
  const markdown = `# Pieśni\n\n## Test\n\n\`\`\`\nD\nŚpiewaj Panu\nBicie : ↓↑↓↑\n↑↓\nhttps://example.org\nG\nAmen\n\`\`\`\n`
  const { songs, artifacts } = parseSongsWithReport(markdown)

  assert.equal(songs.length, 1)
  assert.deepEqual(
    songs[0].lines.map((line) => line.text),
    ['Śpiewaj Panu', 'Amen'],
  )
  assert.equal(artifacts.length, 1)
  assert.ok(artifacts[0].removedLines >= 2)
  assert.ok(artifacts[0].urls >= 1)
})

test('parsePrayersWithReport czyści URL i raportuje artefakty', () => {
  const markdown = `# Modlitwy\n\n## Modlitwa\n\nPanie, wysłuchaj. https://example.org\n\n↑↓\nAmen.\n`
  const { prayers, artifacts } = parsePrayersWithReport(markdown)

  assert.equal(prayers.length, 1)
  assert.doesNotMatch(prayers[0].body, /http/)
  assert.equal(artifacts.length, 1)
})

test('isPrayerEntry odrzuca artykuły i FAQ ze scrapera', () => {
  assert.equal(isPrayerEntry('Droga Krzyżowa'), true)
  assert.equal(isPrayerEntry('Litania do św. Michała'), true)
  assert.equal(isPrayerEntry('Co to jest modlitwa'), false)
  assert.equal(isPrayerEntry('Dlaczego w ogóle trzeba się modlić?'), false)
  assert.equal(isPrayerEntry('Chwila modlitwy'), false)
  assert.equal(isPrayerEntry('Medytacja Chrześcijańska'), false)
})

test('dedupeEntries zostawia najdłuższą wersję tytułu', () => {
  const short = { title: 'Droga Krzyżowa', body: 'krótka' }
  const long = { title: 'Droga Krzyżowa', body: 'znacznie dłuższa treść' }
  const other = { title: 'Różaniec', body: 'inna' }

  const result = dedupeEntries([short, long, other])

  assert.equal(result.entries.length, 2)
  assert.ok(result.entries.includes(long))
  assert.equal(result.removed.length, 1)
  assert.equal(result.removed[0].size, short.body.length)
})

test('isPolishSong odrzuca utwory angielskie, łacińskie i hiszpańskie', () => {
  assert.equal(
    isPolishSong('White Iverson', [
      { text: "I'm saucin', I'm swaggin' on you" },
      { text: "Watch out, that's my shot, that's my shot" },
      { text: 'I got some braids and I got some hoes' },
    ]),
    false,
  )
  assert.equal(
    isPolishSong('Laudate Dominum', [
      { text: 'Laudate Dominum omnes gentes' },
      { text: 'Magnificat anima mea Dominum' },
    ]),
    false,
  )
  assert.equal(
    isPolishSong('Tenemos tanto', [
      { text: 'Tenemos tanto, tanto, tanto' },
      { text: 'par estar agradecidos' },
    ]),
    false,
  )
  assert.equal(
    isPolishSong('Barka', [
      { text: 'Pan kiedyś stanął nad brzegiem' },
      { text: 'Szukał ludzi gotowych pójść za Nim' },
    ]),
    true,
  )
})

test('separatePrayerSongs przenosi litanię do modlitw, resztę zostawia', () => {
  const songs = [
    { title: 'Litania zaufania', lines: [{ text: 'Panie, ufam Tobie' }] },
    { title: 'Barka', lines: [{ text: 'Pan kiedyś stanął nad brzegiem' }] },
  ]
  const prayers = []

  const result = separatePrayerSongs(songs, prayers)

  assert.equal(result.songs.length, 1)
  assert.equal(result.songs[0].title, 'Barka')
  assert.equal(result.prayers.length, 1)
  assert.equal(result.prayers[0].title, 'Litania zaufania')
  assert.equal(result.moved.length, 1)
})

test('parseSongsWithReport usuwa znaczniki sekcji i rozdziela zwrotki', () => {
  const markdown = `# Pieśni\n\n## Test\n\n\`\`\`\nD\n[Zwrotka 1]Pierwsza linia\n[Refren]Refren pieśni\n\`\`\`\n`
  const { songs } = parseSongsWithReport(markdown)

  assert.equal(songs.length, 1)
  assert.deepEqual(
    songs[0].lines.map((line) => line.text),
    ['Pierwsza linia', '', 'Refren pieśni'],
  )
})

test('classifySong przypisuje kategorię z tytułu lub tekstu', () => {
  assert.equal(classifySong('Bóg się rodzi', []), 'Bożonarodzeniowe')
  assert.equal(classifySong('Barka', [{ text: 'Pan kiedyś stanął nad brzegiem' }]), 'Inne')
  assert.equal(classifySong('Alleluja, chwalcie Pana', []), 'Uwielbienie')
  assert.equal(classifySong('Matko Boska Częstochowska', []), 'Maryjne')
  assert.equal(classifySong('Krzyżu święty', []), 'Wielkopostne')
})

test('classifyPrayer rozpoznaje typy modlitw i daje fallback', () => {
  assert.equal(classifyPrayer('Litania do św. Michała', 'Kyrie eleison'), 'Święci')
  assert.equal(classifyPrayer('Nowenna do św. Rity', 'Modlitwa'), 'Święci')
  assert.equal(classifyPrayer('Koronka do Miłosierdzia Bożego', ''), 'Miłosierdzie')
  assert.equal(classifyPrayer('Ojcze Nasz', 'Ojcze nasz, któryś jest w niebie'), 'Liturgiczne')
  assert.equal(classifyPrayer('Modlitwa dziękczynna', 'Dziękuję Ci, Panie'), 'Dziękczynne')
  assert.equal(classifyPrayer('Krótka modlitwa', 'Panie, pomóż'), 'Błagalne')
  assert.equal(classifyPrayer('Modlitwa bez słów', ''), 'Inne')
})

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

test('isPolishPrayer zostawia modlitwy po polsku', () => {
  assert.equal(isPolishPrayer('Boże, dziękuję Ci za ten dzień.\nProszę Cię, prowadź mnie przez życie.'), true)
  assert.equal(isPolishPrayer('Jezu, ufam Tobie.'), true)
})

test('isPolishPrayer odrzuca łacinę, transliterację i cyrylicę', () => {
  assert.equal(isPolishPrayer('Pater noster, qui es in caelis, sanctificetur nomen tuum.'), false)
  assert.equal(isPolishPrayer('Abbā ḥū lān, netquadash shmokh.'), false)
  assert.equal(isPolishPrayer('Отче наш, иже еси на небесех.'), false)
})

test('parsePrayers usuwa modlitwy w innym języku', () => {
  const prayers = parsePrayers(MIXED_LANGUAGE_MD)
  assert.equal(prayers.length, 1)
  assert.equal(prayers[0].title, 'Modlitwy codzienne')
})

test('sanitizePrayerSource usuwa sekcje w innym języku, zachowuje polskie', () => {
  const clean = sanitizePrayerSource(MIXED_LANGUAGE_MD)

  assert.match(clean, /## Modlitwy codzienne/)
  assert.doesNotMatch(clean, /łacinie|wielu językach|Abbun|Pater noster/)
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

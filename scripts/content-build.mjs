#!/usr/bin/env node
/**
 * Buduje katalog treści z plików źródłowych (ADR-0022).
 *
 * Wejście: `apps/api/content/source/piesni.md` i `modlitwy.md` - zrzuty
 * śpiewnika i serwisu modlitw. Wyjście: `apps/api/content/catalog.generated.json`
 * w formacie `catalog.json` (ADR-0018), gotowy do importu przy starcie API.
 *
 * Skrypt nie ma zależności - tylko standardowa biblioteka Node.
 *
 * Uruchomienie:
 *   npm run content:build
 *   node scripts/content-build.mjs --prayers=plik.md --songs=plik.md --out=plik.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_PRAYERS = join(ROOT, 'apps', 'api', 'content', 'source', 'modlitwy.md')
const DEFAULT_SONGS = join(ROOT, 'apps', 'api', 'content', 'source', 'piesni.md')
const DEFAULT_OUT = join(ROOT, 'apps', 'api', 'content', 'catalog.generated.json')

export const SOURCES = {
  song: {
    name: 'Śpiewnik religijny (spiewnik.wywrota.pl)',
    url: 'https://spiewnik.wywrota.pl/piosenki-religijne',
  },
  prayer: {
    name: 'Modlitwy katolickie (adonai.pl)',
    url: 'https://adonai.pl/modlitwy/',
  },
}

const PRAYER_CUT_MARKERS = [
  /^\s*Wasze komentarze:\s*$/i,
  /^\s*Jeszcze nikt nie skomentował.*$/i,
  /^\s*Autor:\s*$/i,
  /^\s*Treść:\s*$/i,
  /^\s*Poprzednia\s*\[/i,
  /^-{3,}\s*$/,
]

/** Token akordu w notacji polskiej/niemieckiej/angielskiej, np. `D`, `fis`, `H7`, `C#m7`, `G/H`. */
const CHORD_TOKEN =
  /^[A-Ha-h](?:#|b|is|es|as|s)?(?:(?:maj|min|dim|aug|sus|add|m|M|°|ø|\+|-)?\d*(?:[#b]\d+)?)?(?:\/[A-H][#b]?|\/\d+)?$/

const isChordToken = (token) => token.length <= 12 && CHORD_TOKEN.test(token)

/** Normalizuje tytuł: usuwa otaczające cudzysłowy i zbędne spacje. */
const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  oacute: 'ó',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  uacute: 'ú',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  bdquo: '„',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
}

/** Dekoduje encje HTML pozostawione przez scraper. */
export const decodeHtmlEntities = (value) =>
  String(value).replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1].toLowerCase() === 'x'
      const code = Number.parseInt(hex ? entity.slice(2) : entity.slice(1), hex ? 16 : 10)
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match
  })

const cleanTitle = (value) =>
  decodeHtmlEntities(value)
    .replace(/\r$/, '')
    .trim()
    .replace(/^["„”]+|["„”]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[-–—]?\s*tab\s*$/i, '')
    .trim()

/** Slug w kebab-case bez polskich znaków. */
export const slugify = (value) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100) || 'bez-tytulu'

/** Dzieli markdown po nagłówkach `## ` na sekcje z tytułem i treścią. */
const sections = (markdown) =>
  markdown
    .replace(/\r\n/g, '\n')
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [titleLine, ...rest] = section.split('\n')
      return { title: cleanTitle(titleLine ?? ''), lines: rest }
    })
    .filter((section) => section.title)

/** Zamienia blok pieśni na wersy `{ text, chords }`; pusta linia to przerwa zwrotki. */
const URL_PATTERN = /(?:https?:\/\/|www\.)\S+/gi
const ARROW_PATTERN = /[↓↑↕⇅⇈⇊⇄⇆↔]/g
const BICIE_LINE = /^\s*(?:bicie|rytm|strumming|pattern)\b/i
const RHYTHM_LINE = /^[\s↓↑↕⇅⇈⇊⇄⇆↔|\-_xX/()[\]0-9]+$/
const EMPTY_BRACKETS = /\(\s*\)|\[\s*\]/g
const TAB_LINE = /^[eEbBgGdDaA]?\s*\|?[-0-9|hH/\\~xX\s]{4,}$/
const SECTION_MARKER =
  /\[\s*(?:zwrotka|refren|ref\.?|intro|outro|bridge|solo|instrumental|przejscie|koniec)\s*\d*\s*\]/gi
const VERSE_SECTION = /^\s*\[\s*zwrotka\b[^\]]*\]/i
const REFRAIN_SECTION = /^\s*\[\s*(?:refren|ref\.?)\b[^\]]*\]/i
const CHORD_ANNOTATION_LINE = /^\s*(?:akordy|chwyty|tonacja|zwrotka|refren)\s*:?\s*$/i
const CHORD_DESCRIPTION_LINE = /\b[a-h](?:is|es)?-?(?:moll|dur)\b/i
const VERSE_CHORDS_LINE = /^\s*\d+\s*wers\s*:/i

const countMatches = (value, pattern) => (value.match(pattern) ?? []).length

const emptyArtifactReport = (title = '') => ({
  title,
  urls: 0,
  rhythm: 0,
  arrows: 0,
  other: 0,
  removedLines: 0,
})

/** Usuwa artefakty scrapera z pojedynczego wersu i uzupełnia raport. */
export const cleanTextLine = (value, report = emptyArtifactReport()) => {
  const decoded = decodeHtmlEntities(value)
  const urls = countMatches(decoded, URL_PATTERN)
  const arrows = countMatches(decoded, ARROW_PATTERN)
  const brackets = countMatches(decoded, EMPTY_BRACKETS)
  const sectionMarkers = countMatches(decoded, SECTION_MARKER)
  report.urls += urls
  report.arrows += arrows
  report.other += brackets + sectionMarkers
  return decoded
    .replace(URL_PATTERN, ' ')
    .replace(ARROW_PATTERN, ' ')
    .replace(EMPTY_BRACKETS, ' ')
    .replace(SECTION_MARKER, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Czy wers jest artefaktem (bicie, rytm, same strzałki, sam znacznik powtórzenia). */
export const isArtifactLine = (value) => {
  const text = String(value ?? '').trim()
  if (!text) return true
  if (BICIE_LINE.test(text)) return true
  if (CHORD_ANNOTATION_LINE.test(text)) return true
  if (CHORD_DESCRIPTION_LINE.test(text)) return true
  if (VERSE_CHORDS_LINE.test(text)) return true
  if (TAB_LINE.test(text)) return true
  return RHYTHM_LINE.test(text) && (/[↓↑↕⇅⇈⇊⇄⇆↔]/.test(text) || /[xX]/.test(text))
}

const songLines = (lines, report = emptyArtifactReport()) => {
  const out = []
  let pendingChords = []
  let pendingStanzaBreak = false
  for (const raw of lines) {
    const text = raw.trimEnd()
    if (!text.trim()) {
      if (out.length > 0 && out[out.length - 1].text !== '') out.push({ text: '', chords: '' })
      continue
    }
    const tokens = text.trim().split(/\s+/)
    if (tokens.every(isChordToken)) {
      pendingChords.push(...tokens)
      continue
    }
    const hasSection = VERSE_SECTION.test(text.trim()) || REFRAIN_SECTION.test(text.trim())
    const cleaned = cleanTextLine(text.trim(), report)
    if (isArtifactLine(cleaned)) {
      report.removedLines += 1
      if (BICIE_LINE.test(cleaned)) report.rhythm += 1
      if (hasSection) pendingStanzaBreak = true
      pendingChords = []
      continue
    }
    if ((hasSection || pendingStanzaBreak) && out.length > 0 && out[out.length - 1].text !== '') {
      out.push({ text: '', chords: '' })
    }
    pendingStanzaBreak = false
    out.push({ text: cleaned, chords: pendingChords.join(' ') })
    pendingChords = []
  }
  while (out.length > 0 && out[out.length - 1].text === '') out.pop()
  return out
}

/** Wyciąga blok ```...``` z sekcji pieśni. */
const fenceContent = (lines) => {
  const start = lines.findIndex((line) => line.trim().startsWith('```'))
  if (start === -1) return []
  const end = lines.findIndex((line, index) => index > start && line.trim().startsWith('```'))
  return lines.slice(start + 1, end === -1 ? lines.length : end)
}

/** Parsuje plik pieśni i zwraca rekordy oraz raport usuniętych artefaktów. */
export function parseSongsWithReport(markdown) {
  const artifacts = []
  const nonPolish = []
  const songs = []
  for (const section of sections(markdown)) {
    const report = emptyArtifactReport(section.title)
    const lines = songLines(fenceContent(section.lines), report)
    if (report.urls || report.rhythm || report.arrows || report.other || report.removedLines) {
      artifacts.push(report)
    }
    if (!lines.some((line) => line.text.trim())) continue
    if (!isPolishSong(section.title, lines)) {
      nonPolish.push({ title: section.title, slug: slugify(section.title) })
      continue
    }
    songs.push({ title: section.title, lines })
  }
  return { songs, artifacts, nonPolish }
}

/** Parsuje plik pieśni na rekordy `{ title, lines }`. */
export function parseSongs(markdown) {
  return parseSongsWithReport(markdown).songs
}

/** Pierwszy znacznik końca treści modlitwy (komentarze, stopka serwisu). */
const prayerCutIndex = (lines) => {
  let cut = lines.length
  for (const [index, line] of lines.entries()) {
    if (PRAYER_CUT_MARKERS.some((marker) => marker.test(line))) {
      cut = index
      break
    }
  }
  return cut
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE_PATTERN = /(?:\+?48[\s-]?)?(?:\d{3}[\s-]?){2}\d{3}\b/g

/** Słowa funkcyjne i słownictwo religijne typowe dla polskiej modlitwy. */
const POLISH_STOPWORDS = new Set(
  (
    'i w we z ze na do od po za przez dla bez pod nad przy o u a ale że bo by aby żeby ' +
    'gdy gdyż jeśli jeżeli jak tak też jeszcze już tylko bardzo który która które którzy ' +
    'ten ta to te ci ja ty on ona ono my wy oni mnie mi ciebie cię tobie ci jego jej ich ' +
    'nas was się sobie swój swoja swoje jest są był była było byli być mam masz ma mamy ' +
    'mają pan panie bóg boga boże jezus jezu chrystus chryste maryja maryjo duch duchu ' +
    'ojciec ojcze syn synu święty święta święte modlitwa modlitwy prosimy proszę dziękuję ' +
    'dziękujemy przebacz zbaw chroń daj niech twoje twoja twój tobą miłość miłosierdzie ' +
    'łaska łaski pokój wiara nadzieja serce dusza ciało życie śmierć grzech grzechy ' +
    'zbawienie kościół kościoła lud ludzi świat ziemia niebo anioł aniołowie święci ' +
    'matka matko amen bądź'
  ).split(/\s+/),
)

const SONG_ENGLISH_WORDS = new Set(
  (
    "the and you i'm im my me we they he she it is are was were to of in on for with this " +
    "that all got some watch out yeah oh ain't aint fuckin ballin swaggin saucin spendin " +
    "rockin love more power life shot pay braids hoes sleeve joes can't cant"
  ).split(/\s+/),
)
const SONG_LATIN_WORDS = new Set(
  (
    'laudate dominum magnificat anima mea sancte spiritus veni creator misericordias ' +
    'aeternum cantabo pater filius sanctus agnus dei eleison kyrie christe omnes gentes saecula'
  ).split(/\s+/),
)
const SONG_SPANISH_WORDS = new Set('tenemos tanto estar agradecidos par'.split(/\s+/))
const SONG_HEBREW_WORDS = new Set('baruch haszszem adonai jeszua hammaszija'.split(/\s+/))

/**
 * Czy pieśń jest po polsku. Odrzuca utwory w całości angielskie, łacińskie,
 * hiszpańskie i hebrajskie; polska pieśń z obcojęzycznym refrenem zostaje.
 */
export function isPolishSong(title, lines = []) {
  const text = `${title} ${lines.map((line) => line.text).join(' ')}`
  const tokens = text
    .toLowerCase()
    .replace(/[^a-ząćęłńóśźż'’ ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const polish =
    (text.match(POLISH_DIACRITICS) ?? []).length +
    tokens.filter((token) => POLISH_STOPWORDS.has(token)).length * 2
  const english = tokens.filter((token) => SONG_ENGLISH_WORDS.has(token)).length
  const latin = tokens.filter((token) => SONG_LATIN_WORDS.has(token)).length
  const spanish = tokens.filter((token) => SONG_SPANISH_WORDS.has(token)).length
  const hebrew = tokens.filter((token) => SONG_HEBREW_WORDS.has(token)).length
  if (hebrew >= 2 || spanish >= 2) return false
  if (latin >= 3 && polish < 12) return false
  if (english >= 5 && english > polish) return false
  return true
}

const POLISH_DIACRITICS = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g
/** Litery charakterystyczne dla transliteracji języków niepolskich (np. aramejskiego). */
const FOREIGN_TRANSLITERATION = /[āēīōūšḥṭṣʿʾŋθž]/gi
const NON_LATIN_SCRIPT = /[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0600-\u06FF]/

/**
 * Czy treść modlitwy jest po polsku.
 *
 * Heurystyka: gęstość polskich znaków diakrytycznych i słów funkcyjnych
 * w stosunku do liczby słów. Odrzuca też inne pismo i transliterację obcą.
 * @param {string} body
 * @returns {boolean}
 */
export function isPolishPrayer(body) {
  const text = String(body ?? '')
  if (NON_LATIN_SCRIPT.test(text)) return false
  const tokens = text
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (tokens.length === 0) return false
  const diacritics = (text.match(POLISH_DIACRITICS) ?? []).length
  const stopwordHits = tokens.filter((token) => POLISH_STOPWORDS.has(token.toLowerCase())).length
  const density = (diacritics + stopwordHits) / tokens.length
  const transliteration = (text.match(FOREIGN_TRANSLITERATION) ?? []).length / tokens.length
  return density >= 0.35 && transliteration < 0.02
}

/** Zastępuje dane kontaktowe fikcyjnymi (AGENTS.md § 14.7). */
export const sanitizeContactData = (value) =>
  value.replace(EMAIL_PATTERN, 'kontakt@example.com').replace(PHONE_PATTERN, '+48 000 000 000')

/** Skleja treść modlitwy: trim, pojedyncze puste linie między akapitami. */
const prayerBody = (lines, report = emptyArtifactReport()) => {
  const kept = []
  for (const raw of lines.slice(0, prayerCutIndex(lines))) {
    if (!raw.trim()) {
      kept.push('')
      continue
    }
    const cleaned = cleanTextLine(raw.trimEnd(), report)
    if (isArtifactLine(cleaned)) {
      report.removedLines += 1
      if (BICIE_LINE.test(cleaned)) report.rhythm += 1
      continue
    }
    kept.push(cleaned)
  }
  return sanitizeContactData(
    kept
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
}

/** Parsuje modlitwy i zwraca rekordy oraz raport usuniętych artefaktów. */
export function parsePrayersWithReport(markdown) {
  const artifacts = []
  const prayers = sections(markdown)
    .map((section) => {
      const report = emptyArtifactReport(section.title)
      const body = prayerBody(section.lines, report)
      return { title: section.title, body, report }
    })
    .filter((prayer) => prayer.body.length > 0 && isPolishPrayer(prayer.body) && isPrayerEntry(prayer.title))
    .map((prayer) => {
      const { report } = prayer
      if (report.urls || report.rhythm || report.arrows || report.other || report.removedLines) {
        artifacts.push(report)
      }
      return { title: prayer.title, body: prayer.body }
    })
  return { prayers, artifacts }
}

/** Parsuje plik modlitw na rekordy `{ title, body }`; pomija treść w innym języku. */
export function parsePrayers(markdown) {
  return parsePrayersWithReport(markdown).prayers
}

/**
 * Usuwa z pliku źródłowego komentarze bloga, dane kontaktowe i modlitwy
 * w innym języku, zachowując tytuły i treść modlitw polskich.
 * Wynik nadpisuje plik tylko przy `--sanitize`.
 */
export function sanitizePrayerSource(markdown) {
  const parts = markdown.replace(/\r\n/g, '\n').split(/^## /m)
  const header = parts[0]?.trimEnd() ?? ''
  const body = parts
    .slice(1)
    .map((part) => {
      const [titleLine, ...rest] = part.split('\n')
      const title = String(titleLine ?? '').trim()
      const content = prayerBody(rest)
      if (content && (!isPolishPrayer(content) || !isPrayerEntry(title))) return ''
      return `## ${title}\n\n${content}`
    })
    .filter(Boolean)
    .join('\n\n')
  return `${header}${header ? '\n\n' : ''}${body}\n`
}

const provenance = (itemType, source, accessDate, verifiedBy) => ({
  item_type: itemType,
  source_name: source.name,
  source_url: source.url,
  source_page: '',
  source_accessed_at: accessDate,
  second_source_name: '',
  second_source_url: '',
  license_status: 'unknown',
  license_code: '',
  license_url: '',
  attribution: '',
  author_text: '',
  author_music: '',
  translator: '',
  arrangement: '',
  death_dates: '',
  verified_at: accessDate,
  verified_by: verifiedBy,
  verification_note:
    `Import zbiorczy z ${source.url} decyzją właściciela repo (${accessDate}); ` +
    'recenzja merytoryczna i korekta treści do uzupełnienia.',
  review_status: 'approved',
  is_published: true,
})

/**
 * Buduje katalog gotowy do importu.
 * @param {{ songs: Array<{title: string, lines: object[]}>, prayers: Array<{title: string, body: string}>, accessDate: string, verifiedBy: string }} input
 */
const normalizeForMatch = (value) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')

const matches = (text, keywords) => keywords.some((keyword) => text.includes(keyword))

const SONG_CATEGORIES = [
  [
    'Bożonarodzeniowe',
    [
      'koled',
      'betlejem',
      'zlob',
      'dzieciatk',
      'pastuszk',
      'wigilij',
      'boze narodzenie',
      'bog sie rodzi',
      'narodzil sie',
    ],
  ],
  ['Wielkanocne', ['zmartwychwstal', 'wielkanoc', 'paschal', 'wielka noc']],
  [
    'Wielkopostne',
    ['krzyz', 'meka', 'droga krzyzowa', 'wielki post', 'pokut', 'grzech', 'cierpien', 'gorzkie zale'],
  ],
  [
    'Maryjne',
    [
      'maryj',
      'matka boza',
      'matko boska',
      'roza',
      'rozaniec',
      'godzinki',
      'aniol panski',
      'niepokalan',
      'fatim',
      'jasna gora',
      'czestochow',
    ],
  ],
  [
    'Eucharystyczne',
    ['eucharyst', 'cialo', 'krwi', 'komuni', 'hosti', 'sakrament', 'msza', 'oltarz', 'chleb'],
  ],
  ['Duch Święty', ['duch swiety', 'duchu swiety', 'zielone swiatki', 'pentecost']],
  ['Miłosierdzie', ['milosierdz', 'koronka', 'jezu ufam tobie', 'faustyn', 'serce jezusa']],
  ['Święci', ['swiety', 'swieta', 'blogoslawion', 'aniol', 'patron', 'sw.']],
  [
    'Liturgiczne',
    ['kyrie', 'gloria', 'sanctus', 'agnus dei', 'baranku', 'credo', 'ojcze nasz', 'wierze w boga', 'litani'],
  ],
  [
    'Uwielbienie',
    [
      'uwielbiam',
      'wielbic',
      'chwala',
      'chwale',
      'godzien',
      'hosanna',
      'alleluja',
      'chwalcie',
      'swiety swiety',
    ],
  ],
  ['Dziękczynne', ['dziekuj', 'dzieki', 'wdzieczn']],
  ['Błagalne', ['prosze', 'prosimy', 'blagam', 'wysluchaj', 'zmiluj', 'pomoc', 'pomoz', 'ratuj']],
]

const PRAYER_CATEGORIES = [
  [
    'Maryjne',
    [
      'maryj',
      'matka boza',
      'matko boska',
      'roza',
      'rozaniec',
      'godzinki',
      'aniol panski',
      'niepokalan',
      'fatim',
      'jasna gora',
      'czestochow',
    ],
  ],
  [
    'Eucharystyczne',
    ['eucharyst', 'cialo', 'krwi', 'komuni', 'hosti', 'sakrament', 'msza', 'oltarz', 'chleb'],
  ],
  ['Miłosierdzie', ['milosierdz', 'koronka', 'jezu ufam tobie', 'faustyn', 'serce jezusa']],
  [
    'Wielkopostne',
    ['krzyz', 'meka', 'droga krzyzowa', 'wielki post', 'pokut', 'grzech', 'cierpien', 'gorzkie zale'],
  ],
  ['Wielkanocne', ['zmartwychwstal', 'wielkanoc', 'paschal', 'wielka noc']],
  [
    'Bożonarodzeniowe',
    [
      'koled',
      'betlejem',
      'zlob',
      'dzieciatk',
      'pastuszk',
      'wigilij',
      'boze narodzenie',
      'bog sie rodzi',
      'narodzil sie',
    ],
  ],
  ['Duch Święty', ['duch swiety', 'duchu swiety', 'zielone swiatki', 'pentecost']],
  ['Święci', ['swiety', 'swieta', 'blogoslawion', 'aniol', 'patron', 'sw.']],
  [
    'Liturgiczne',
    ['kyrie', 'gloria', 'sanctus', 'agnus dei', 'baranku', 'credo', 'ojcze nasz', 'wierze w boga', 'litani'],
  ],
  ['Uwielbienie', ['uwielbiam', 'wielbic', 'chwala', 'chwale', 'godzien', 'hosanna', 'alleluja', 'chwalcie']],
  ['Dziękczynne', ['dziekuj', 'dzieki', 'wdzieczn']],
  ['Błagalne', ['prosze', 'prosimy', 'blagam', 'wysluchaj', 'zmiluj', 'pomoc', 'pomoz', 'ratuj']],
]

/** Kategoria pieśni z tytułu i tekstu; zawsze zwraca wartość (fallback `Inne`). */
export function classifySong(title, lines = []) {
  const text = normalizeForMatch([title, ...lines.map((line) => line.text)].join(' '))
  for (const [category, keywords] of SONG_CATEGORIES) {
    if (matches(text, keywords)) return category
  }
  return 'Inne'
}

/** Kategoria modlitwy z tytułu i treści; zawsze zwraca wartość (fallback `Inne`). */
export function classifyPrayer(title, body = '') {
  const text = normalizeForMatch(`${title} ${body}`)
  for (const [category, keywords] of PRAYER_CATEGORIES) {
    if (matches(text, keywords)) return category
  }
  return 'Inne'
}

const NON_PRAYER_TITLE =
  /^(co|czym|jak|dlaczego|czy|kiedy|gdzie|kto|po co|do czego|w jaki sposob|w czym|na czym)\b|\?/i
const NON_PRAYER_INFO =
  /(zbior|spis|katalog|chwila modlitwy|medytacja|lectio divina|duchowa adopcja|krotka historia)/i

/** Czy tytuł opisuje modlitwę, a nie artykuł/FAQ ze scrapera. */
export const isPrayerEntry = (title) => {
  const normalized = normalizeForMatch(String(title ?? '')).trim()
  if (!normalized) return false
  if (/^(modlitwy|litanie|nowenny|koronki)$/.test(normalized)) return false
  return !NON_PRAYER_TITLE.test(normalized) && !NON_PRAYER_INFO.test(normalized)
}

const entrySize = (entry) =>
  Array.isArray(entry.lines)
    ? entry.lines.reduce((sum, line) => sum + (line.text ?? '').length, 0)
    : String(entry.body ?? '').length

/**
 * Usuwa duplikaty o tym samym tytule (bez wielkości liter i diakrytyków),
 * zostawiając najdłuższą wersję. Zwraca też listę usuniętych.
 */
export function dedupeEntries(entries) {
  const groups = new Map()
  for (const entry of entries) {
    const key = normalizeForMatch(entry.title)
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }
  const kept = []
  const removed = []
  for (const group of groups.values()) {
    if (group.length === 1) {
      kept.push(group[0])
      continue
    }
    const best = [...group].sort((a, b) => entrySize(b) - entrySize(a))[0]
    kept.push(best)
    for (const entry of group) {
      if (entry !== best) removed.push({ title: entry.title, size: entrySize(entry) })
    }
  }
  return { entries: kept, removed }
}

const normalizeTitleKey = (value) =>
  normalizeForMatch(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
const PRAYER_TYPE_TITLE = /^(litania|nowenna|koronka|modlitwa|rozaniec|droga krzyzowa|adoracja|nabozenstwo)\b/

/**
 * Przenosi do modlitw utwory, których tytuł wskazuje na modlitwę (litania,
 * nowenna, koronka, różaniec, droga krzyżowa...). Jeśli modlitwa o tym samym
 * tytule już istnieje, usuwa duplikat z pieśni. Zwraca raport operacji.
 */
export function separatePrayerSongs(songs, prayers) {
  const prayerKeys = new Set(prayers.map((prayer) => normalizeTitleKey(prayer.title)))
  const keptSongs = []
  const moved = []
  const removed = []
  for (const song of songs) {
    const key = normalizeTitleKey(song.title)
    if (prayerKeys.has(key)) {
      removed.push({ title: song.title, reason: 'duplikat pieśń/modlitwa' })
      continue
    }
    if (!PRAYER_TYPE_TITLE.test(key)) {
      keptSongs.push(song)
      continue
    }
    const body = song.lines
      .map((line) => line.text)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (!body) {
      removed.push({ title: song.title, reason: 'pusta treść' })
      continue
    }
    prayers.push({ title: song.title, body })
    prayerKeys.add(key)
    moved.push({ title: song.title })
  }
  return { songs: keptSongs, prayers, moved, removed }
}

export function buildCatalog({ songs, prayers, accessDate, verifiedBy }) {
  const items = []
  const used = new Set()

  const add = (itemType, entry) => {
    const base = slugify(entry.title)
    let slug = base
    for (let suffix = 2; used.has(`${itemType}:${slug}`); suffix += 1) slug = `${base}-${suffix}`
    used.add(`${itemType}:${slug}`)
    const category =
      itemType === 'song' ? classifySong(entry.title, entry.lines) : classifyPrayer(entry.title, entry.body)
    const common = {
      ...provenance(itemType, SOURCES[itemType], accessDate, verifiedBy),
      slug,
      title: entry.title,
      category,
      sort_order: items.length,
    }
    if (itemType === 'song') {
      items.push({ ...common, tags: [], author: '', lines: entry.lines })
    } else {
      items.push({ ...common, subtitle: '', body: entry.body })
    }
  }

  for (const song of songs) add('song', song)
  for (const prayer of prayers) add('prayer', prayer)

  return {
    version: 1,
    updated_at: accessDate,
    status_note:
      'Wygenerowane przez scripts/content-build.mjs. Nie edytuj ręcznie - zmień źródło i przebuduj.',
    items,
  }
}

const arg = (name, fallback) => {
  const prefix = `--${name}=`
  const found = process.argv.slice(2).find((value) => value.startsWith(prefix))
  return found ? found.slice(prefix.length) : fallback
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const accessDate = arg('date', new Date().toISOString().slice(0, 10))
  const verifiedBy = arg('verified-by', 'pasjonatprogramowania')
  const prayersPath = arg('prayers', DEFAULT_PRAYERS)
  const rawPrayers = readFileSync(prayersPath, 'utf8')
  const allPrayers = parsePrayersWithReport(rawPrayers)
  const removedPrayers = sections(rawPrayers).length - allPrayers.prayers.length
  if (removedPrayers > 0) {
    console.log(`content:build: usunięto ${removedPrayers} modlitw (inne języki lub puste)`)
  }
  if (process.argv.includes('--sanitize')) {
    writeFileSync(prayersPath, sanitizePrayerSource(rawPrayers), 'utf8')
    console.log(`content:build: oczyszczono źródło modlitw -> ${prayersPath}`)
  }
  const { prayers, artifacts: prayerArtifacts } = parsePrayersWithReport(readFileSync(prayersPath, 'utf8'))
  const {
    songs,
    artifacts: songArtifacts,
    nonPolish: nonPolishSongs,
  } = parseSongsWithReport(readFileSync(arg('songs', DEFAULT_SONGS), 'utf8'))
  const separated = separatePrayerSongs(songs, prayers)
  const { entries: uniqueSongs, removed: songDuplicates } = dedupeEntries(separated.songs)
  const { entries: uniquePrayers, removed: prayerDuplicates } = dedupeEntries(separated.prayers)
  const catalog = buildCatalog({
    songs: uniqueSongs,
    prayers: uniquePrayers,
    accessDate,
    verifiedBy,
  })
  const out = arg('out', DEFAULT_OUT)
  writeFileSync(out, `${JSON.stringify(catalog, null, 1)}\n`, 'utf8')
  const reportPath = join(ROOT, 'apps', 'api', 'content', 'artifact-report.json')
  const duplicates = [
    ...songDuplicates.map((entry) => ({ item_type: 'song', ...entry })),
    ...prayerDuplicates.map((entry) => ({ item_type: 'prayer', ...entry })),
  ]
  writeFileSync(
    reportPath,
    `${JSON.stringify(
      {
        songs: songArtifacts,
        prayers: prayerArtifacts,
        duplicates,
        movedToPrayers: separated.moved,
        crossTypeRemoved: separated.removed,
        nonPolishSongs,
      },
      null,
      2,
    )}\n`,
    'utf8',
  )
  console.log(
    `content:build: ${uniqueSongs.length} pieśni, ${uniquePrayers.length} modlitw -> ${out} (${catalog.items.length} rekordów)`,
  )
  console.log(
    `content:build: przeniesiono do modlitw ${separated.moved.length}, usunięto duplikaty między typami ${separated.removed.length}`,
  )
  console.log(`content:build: usunięto ${nonPolishSongs.length} piosenek w innym języku`)
  console.log(`content:build: usunięto ${duplicates.length} duplikatów tytułów (zostaje najdłuższa wersja)`)
  console.log(
    `content:build: artefakty usunięte w ${songArtifacts.length} pieśniach i ${prayerArtifacts.length} modlitwach -> ${reportPath}`,
  )
}

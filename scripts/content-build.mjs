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
const cleanTitle = (value) =>
  value
    .replace(/\r$/, '')
    .trim()
    .replace(/^["„”]+|["„”]+$/g, '')
    .replace(/\s+/g, ' ')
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
const songLines = (lines) => {
  const out = []
  let pendingChords = []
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
    out.push({ text: text.trim(), chords: pendingChords.join(' ') })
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

/** Parsuje plik pieśni na rekordy `{ title, lines }`. */
export function parseSongs(markdown) {
  return sections(markdown)
    .map((section) => ({ title: section.title, lines: songLines(fenceContent(section.lines)) }))
    .filter((song) => song.lines.some((line) => line.text.trim()))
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

/** Zastępuje dane kontaktowe fikcyjnymi (AGENTS.md § 14.7). */
export const sanitizeContactData = (value) =>
  value.replace(EMAIL_PATTERN, 'kontakt@example.com').replace(PHONE_PATTERN, '+48 000 000 000')

/** Skleja treść modlitwy: trim, pojedyncze puste linie między akapitami. */
const prayerBody = (lines) =>
  sanitizeContactData(
    lines
      .slice(0, prayerCutIndex(lines))
      .map((line) => line.trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )

/** Parsuje plik modlitw na rekordy `{ title, body }`. */
export function parsePrayers(markdown) {
  return sections(markdown)
    .map((section) => ({ title: section.title, body: prayerBody(section.lines) }))
    .filter((prayer) => prayer.body.length > 0)
}

/**
 * Usuwa z pliku źródłowego komentarze bloga i dane kontaktowe, zachowując
 * tytuły i treść modlitw. Wynik nadpisuje plik tylko przy `--sanitize`.
 */
export function sanitizePrayerSource(markdown) {
  const parts = markdown.replace(/\r\n/g, '\n').split(/^## /m)
  const header = parts[0]?.trimEnd() ?? ''
  const body = parts
    .slice(1)
    .map((part) => {
      const [titleLine, ...rest] = part.split('\n')
      return `## ${String(titleLine ?? '').trim()}\n\n${prayerBody(rest)}`
    })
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
export function buildCatalog({ songs, prayers, accessDate, verifiedBy }) {
  const items = []
  const used = new Set()

  const add = (itemType, entry) => {
    const base = slugify(entry.title)
    let slug = base
    for (let suffix = 2; used.has(`${itemType}:${slug}`); suffix += 1) slug = `${base}-${suffix}`
    used.add(`${itemType}:${slug}`)
    const common = {
      ...provenance(itemType, SOURCES[itemType], accessDate, verifiedBy),
      slug,
      title: entry.title,
      category: '',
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
  if (process.argv.includes('--sanitize')) {
    writeFileSync(prayersPath, sanitizePrayerSource(rawPrayers), 'utf8')
    console.log(`content:build: oczyszczono źródło modlitw -> ${prayersPath}`)
  }
  const prayers = parsePrayers(readFileSync(prayersPath, 'utf8'))
  const songs = parseSongs(readFileSync(arg('songs', DEFAULT_SONGS), 'utf8'))
  const catalog = buildCatalog({ songs, prayers, accessDate, verifiedBy })
  const out = arg('out', DEFAULT_OUT)
  writeFileSync(out, `${JSON.stringify(catalog, null, 1)}\n`, 'utf8')
  console.log(
    `content:build: ${songs.length} pieśni, ${prayers.length} modlitw -> ${out} (${catalog.items.length} rekordów)`,
  )
}

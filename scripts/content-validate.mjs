#!/usr/bin/env node
/**
 * Walidator rejestru treści (ADR-0018, issue #156).
 *
 * Uruchomienie: npm run content:validate [-- --file <plik>]
 * Kod wyjścia 1, jeśli jakikolwiek rekord jest niepoprawny.
 *
 * Skrypt nie ma zależności: czyta JSON, sprawdza pola i symbole akordów
 * względem `apps/web/src/assets/chords.json`. Ta sama walidacja jest używana
 * przez `scripts/content-import.mjs` przed pierwszym zapisem do bazy.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CATALOG = join(ROOT, 'apps', 'api', 'content', 'catalog.json')
const DEFAULT_CHORDS = join(ROOT, 'apps', 'web', 'src', 'assets', 'chords.json')

export const LICENSE_STATUSES = [
  'public_domain',
  'cc_by',
  'cc_by_sa',
  'cc_by_nd',
  'permission',
  'licensed',
  'unknown',
  'forbidden',
]

export const PUBLISHABLE_LICENSE_STATUSES = [
  'public_domain',
  'cc_by',
  'cc_by_sa',
  'cc_by_nd',
  'permission',
  'licensed',
]

export const REVIEW_STATUSES = ['pending', 'approved', 'blocked']

const ITEM_TYPES = ['song', 'prayer']
const MAX = {
  slug: 160,
  title: 200,
  author_text: 200,
  author_music: 200,
  translator: 200,
  arrangement: 200,
  death_dates: 300,
  source_name: 300,
  source_url: 512,
  source_page: 120,
  second_source_name: 300,
  second_source_url: 512,
  license_code: 120,
  license_url: 512,
  attribution: 1000,
  verified_by: 160,
  verification_note: 4000,
  category: 80,
  subtitle: 200,
}

export function loadChordDictionary(path = DEFAULT_CHORDS) {
  const data = JSON.parse(readFileSync(path, 'utf8'))
  return new Set(Object.keys(data))
}

const isText = (value) => typeof value === 'string' && value.trim().length > 0
const isOptionalText = (value) => value === undefined || value === null || typeof value === 'string'
const isHttpUrl = (value) => {
  if (!isText(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}
const isIsoDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const isSlug = (value) => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
const isCc = (status) => status === 'cc_by' || status === 'cc_by_sa' || status === 'cc_by_nd'

function hasDeathDates(value) {
  if (!isText(value)) return false
  return /\b(1[0-9]{3}|20[0-9]{2})\b/.test(value) || /nieznan/i.test(value)
}

function checkMax(errors, item, field) {
  const value = item[field]
  if (typeof value === 'string' && MAX[field] && value.length > MAX[field]) {
    errors.push(`${field}: przekracza ${MAX[field]} znaków`)
  }
}

function checkSongLines(errors, warnings, item, chordDictionary, published) {
  if (!Array.isArray(item.lines) || item.lines.length === 0) {
    errors.push('lines: wymagana niepusta tablica')
    return
  }
  let nonEmpty = 0
  let missingChords = 0
  item.lines.forEach((line, index) => {
    if (!line || typeof line !== 'object') {
      errors.push(`lines[${index}]: oczekiwano obiektu`)
      return
    }
    if (typeof line.text !== 'string') errors.push(`lines[${index}].text: oczekiwano tekstu`)
    if (typeof line.chords !== 'string') errors.push(`lines[${index}].chords: oczekiwano tekstu`)
    if (isText(line.text)) nonEmpty += 1
    const symbols = String(line.chords ?? '')
      .split(/\s+/)
      .filter(Boolean)
    for (const symbol of symbols) {
      if (!chordDictionary.has(symbol)) {
        errors.push(`lines[${index}].chords: nieznany chwyt "${symbol}" (brak w chords.json)`)
      }
    }
    if (published && isText(line.text) && symbols.length === 0) missingChords += 1
  })
  if (nonEmpty === 0) errors.push('lines: brak niepustego wersu tekstu')
  if (missingChords > 0) {
    warnings.push(
      `lines: publikowana pieśń ma ${missingChords} wersów bez akordów (do uzupełnienia przez gitarzystę)`,
    )
  }
}

function checkPrayerBody(errors, item, published) {
  if (!isText(item.body)) {
    errors.push('body: wymagany niepusty tekst')
    return
  }
  if (/<[^>]*>/.test(item.body)) errors.push('body: HTML jest zabroniony')
  if (/javascript:/i.test(item.body)) errors.push('body: niedozwolony schemat javascript:')
  if (published && item.body.length > 50000) errors.push('body: przekracza 50000 znaków')
}

function checkProvenance(errors, item, published) {
  const status = item.license_status
  if (!LICENSE_STATUSES.includes(status)) {
    errors.push(`license_status: nieznana wartość "${status}"`)
    return
  }
  for (const field of [
    'author_text',
    'author_music',
    'translator',
    'arrangement',
    'death_dates',
    'source_name',
    'source_page',
    'second_source_name',
    'license_code',
    'attribution',
    'verified_by',
    'verification_note',
  ]) {
    if (!isOptionalText(item[field])) errors.push(`${field}: oczekiwano tekstu`)
    checkMax(errors, item, field)
  }
  for (const field of ['source_url', 'second_source_url', 'license_url']) {
    if (isText(item[field]) && !isHttpUrl(item[field])) {
      errors.push(`${field}: oczekiwano adresu http(s)`)
    }
    if (typeof item[field] === 'string' && item[field].length > 512) {
      errors.push(`${field}: przekracza 512 znaków`)
    }
  }
  if (isText(item.source_accessed_at) && !isIsoDate(item.source_accessed_at)) {
    errors.push('source_accessed_at: oczekiwano daty RRRR-MM-DD')
  }
  if (isText(item.verified_at) && !isIsoDate(item.verified_at)) {
    errors.push('verified_at: oczekiwano daty RRRR-MM-DD')
  }

  // Wymagania zależą od statusu, nie od publikacji: rekord roboczy też musi
  // mieć komplet, inaczej nie da się go zrecenzować.
  if (status === 'public_domain' && !hasDeathDates(item.death_dates)) {
    errors.push('death_dates: domena publiczna wymaga dat śmierci albo "autor nieznany; wyd. <rok>"')
  }
  if (isCc(status)) {
    if (!isText(item.attribution)) errors.push('attribution: wymagane dla licencji CC')
    if (!isHttpUrl(item.license_url)) errors.push('license_url: wymagane dla licencji CC')
  }
  if (
    (status === 'permission' || status === 'licensed') &&
    !isText(item.license_code) &&
    !isText(item.verification_note)
  ) {
    errors.push('license_code: zgoda/licencja wymaga numeru dokumentu albo notatki')
  }

  if (!published) return

  if (!PUBLISHABLE_LICENSE_STATUSES.includes(status)) {
    errors.push(`license_status: "${status}" nie pozwala publikować`)
  }
  if (item.review_status !== 'approved') {
    errors.push('review_status: publikacja wymaga statusu "approved"')
  }
  if (!isText(item.source_name)) errors.push('source_name: wymagane do publikacji')
  if (!isHttpUrl(item.source_url)) errors.push('source_url: wymagane do publikacji')
  if (!isIsoDate(item.source_accessed_at)) errors.push('source_accessed_at: wymagane do publikacji')
  if (!isIsoDate(item.verified_at)) errors.push('verified_at: wymagane do publikacji')
  if (!isText(item.verified_by)) errors.push('verified_by: wymagane do publikacji')
}

export function validateCatalog(catalog, options = {}) {
  const errors = []
  const warnings = []
  const chordDictionary = options.chordDictionary ?? loadChordDictionary()
  if (!catalog || typeof catalog !== 'object') {
    return { ok: false, errors: ['catalog: oczekiwano obiektu'], warnings, counts: {} }
  }
  if (!Array.isArray(catalog.items)) {
    return { ok: false, errors: ['catalog.items: oczekiwano tablicy'], warnings, counts: {} }
  }
  const seen = new Set()
  const counts = { song: 0, prayer: 0, published: 0, pending: 0 }

  catalog.items.forEach((item, index) => {
    const label = `items[${index}]${item && item.slug ? ` (${item.slug})` : ''}`
    const local = []
    if (!item || typeof item !== 'object') {
      errors.push(`${label}: oczekiwano obiektu`)
      return
    }
    if (!ITEM_TYPES.includes(item.item_type)) local.push(`item_type: oczekiwano song|prayer`)
    if (!isText(item.pilgrimage_slug)) local.push('pilgrimage_slug: wymagane')
    if (!isSlug(item.slug)) local.push('slug: wymagany kebab-case (a-z, 0-9, -)')
    if (typeof item.slug === 'string' && item.slug.length > MAX.slug)
      local.push(`slug: przekracza ${MAX.slug} znaków`)
    if (!isText(item.title)) local.push('title: wymagane')
    if (typeof item.title === 'string' && item.title.length > MAX.title)
      local.push(`title: przekracza ${MAX.title} znaków`)
    if (!isOptionalText(item.category)) local.push('category: oczekiwano tekstu')
    if (
      item.tags !== undefined &&
      (!Array.isArray(item.tags) || item.tags.some((t) => typeof t !== 'string'))
    ) {
      local.push('tags: oczekiwano tablicy tekstów')
    }
    if (item.sort_order !== undefined && typeof item.sort_order !== 'number')
      local.push('sort_order: oczekiwano liczby')
    if (typeof item.is_published !== 'boolean') local.push('is_published: oczekiwano boolean')
    if (item.review_status !== undefined && !REVIEW_STATUSES.includes(item.review_status)) {
      local.push('review_status: oczekiwano pending|approved|blocked')
    }
    const published = item.is_published === true
    if (published) counts.published += 1
    if (item.review_status === 'pending') counts.pending += 1

    if (item.item_type === 'song') {
      counts.song += 1
      checkSongLines(local, warnings, item, chordDictionary, published)
    } else if (item.item_type === 'prayer') {
      counts.prayer += 1
      checkPrayerBody(local, item, published)
    }
    checkProvenance(local, item, published)

    const key = `${item.item_type}:${item.pilgrimage_slug}:${item.slug}`
    if (seen.has(key)) local.push('duplikat klucza (item_type, pilgrimage_slug, slug)')
    seen.add(key)

    for (const error of local) errors.push(`${label}: ${error}`)
  })

  return { ok: errors.length === 0, errors, warnings, counts }
}

function main() {
  const fileFlag = process.argv.find((arg) => arg.startsWith('--file='))
  const file = fileFlag ? fileFlag.slice('--file='.length) : DEFAULT_CATALOG
  const catalog = JSON.parse(readFileSync(file, 'utf8'))
  const result = validateCatalog(catalog)
  if (result.warnings.length > 0) {
    console.warn(`content:validate: ${result.warnings.length} ostrzeżeń`)
    for (const warning of result.warnings.slice(0, 5)) console.warn(` - ${warning}`)
    if (result.warnings.length > 5) {
      console.warn(` - ... i ${result.warnings.length - 5} więcej`)
    }
  }
  if (!result.ok) {
    console.error(`content:validate: ${result.errors.length} błędów w ${file}`)
    for (const error of result.errors) console.error(` - ${error}`)
    process.exit(1)
  }
  console.log(
    `content:validate: OK (${result.counts.song} pieśni, ${result.counts.prayer} modlitw, ` +
      `${result.counts.published} opublikowanych, ${result.counts.pending} oczekuje na recenzję)`,
  )
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (error) {
    console.error(`content:validate: ${error.message}`)
    process.exit(1)
  }
}

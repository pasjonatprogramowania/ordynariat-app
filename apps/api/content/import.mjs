#!/usr/bin/env node
/**
 * Import treści do PocketBase przy starcie kontenera (ADR-0022).
 *
 * Czyta `catalog.json` (rejestr redakcyjny) i `catalog.generated.json`
 * (pieśni i modlitwy ze źródeł). Import jest idempotentny i wersjonowany:
 * dla każdej opublikowanej pielgrzymki zapisuje znacznik w `content_imports`;
 * kolejny start z tym samym plikiem nie wysyła już rekordów.
 *
 * Bez `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` import jest pomijany z ostrzeżeniem
 * (kontener produkcyjny i tak wymaga tych zmiennych).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateGeneratedCatalog } from './validate.mjs'

const CONTENT_DIR = dirname(fileURLToPath(import.meta.url))
// Zmiana logiki importu wymaga ponownego zapisu rekordów na istniejących bazach.
const IMPORTER_VERSION = '4'
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD
const SINGLE_PILGRIMAGE = process.env.CONTENT_PILGRIMAGE_SLUG || ''

export const contentVersion = (parts) =>
  createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16)

/** Escape wartości do filtra PocketBase (ciąg w cudzysłowach). */
export const escapeFilterValue = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** Normalizuje tekst do wyszukiwania: bez wielkości liter i polskich znaków. */
export const normalizeSearchText = (value) =>
  String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')

/** Tekst do wyszukiwania serwerowego: tytuł, kategoria, tagi i treść, bez diakrytyków. */
export function searchText(item) {
  const parts =
    item.item_type === 'song'
      ? [item.title, item.category, ...(item.tags ?? []), ...(item.lines ?? []).map((line) => line.text)]
      : [item.title, item.category, item.body]
  return normalizeSearchText(
    parts
      .filter((part) => typeof part === 'string' && part.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
}

/** Łączna długość treści: tekst wersów pieśni albo treść modlitwy. */
const contentLength = (item) =>
  item.item_type === 'song'
    ? (item.lines ?? []).reduce((sum, line) => sum + (line.text ?? '').length, 0)
    : (item.body ?? '').length

/** Rekord API z katalogu - tylko pola istniejące w kolekcji. */
export function toPayload(item, pilgrimageId) {
  const common = {
    pilgrimage: pilgrimageId,
    slug: item.slug,
    title: item.title,
    content_length: contentLength(item),
    category: item.category || '',
    sort_order: item.sort_order ?? 0,
    is_published: item.is_published === true,
    author_text: item.author_text || '',
    author_music: item.author_music || '',
    translator: item.translator || '',
    arrangement: item.arrangement || '',
    death_dates: item.death_dates || '',
    source_name: item.source_name || '',
    source_url: item.source_url || '',
    source_page: item.source_page || '',
    source_accessed_at: item.source_accessed_at || '',
    second_source_name: item.second_source_name || '',
    second_source_url: item.second_source_url || '',
    license_status: item.license_status || 'unknown',
    license_code: item.license_code || '',
    license_url: item.license_url || '',
    attribution: item.attribution || '',
    verified_at: item.verified_at || '',
    verified_by: item.verified_by || '',
    verification_note: item.verification_note || '',
  }
  if (item.item_type === 'song') {
    return {
      ...common,
      author: (item.author_text || '').slice(0, 120),
      tags: item.tags || [],
      lines: item.lines || [],
      search_text: searchText(item),
    }
  }
  return {
    ...common,
    subtitle: item.subtitle || '',
    body: item.body || '',
    search_text: searchText(item),
  }
}

const itemKey = (item) => `${item.item_type}:${item.slug}`

/** Prefiks noty nadawanej wyłącznie rekordom wygenerowanym przez importer. */
const IMPORTED_NOTE_PREFIX = 'Import zbiorczy'

/**
 * Rekordy wygenerowane przez importer, których nie ma już w katalogu.
 * Rekordy redakcyjne (inna nota weryfikacji) nigdy nie są zwracane.
 * @param {Array<{slug: string, verification_note?: string}>} records
 * @param {string[]} desiredSlugs
 */
export function recordsToPrune(records, desiredSlugs) {
  const desired = new Set(desiredSlugs)
  return records.filter(
    (record) =>
      String(record.verification_note ?? '').startsWith(IMPORTED_NOTE_PREFIX) && !desired.has(record.slug),
  )
}

/** Rekordy dla jednej pielgrzymki: generowane dla wszystkich, redakcyjne tylko dla swojej. */
export function itemsForPilgrimage(generated, editorial, pilgrimageSlug) {
  const merged = new Map()
  for (const item of generated) merged.set(itemKey(item), item)
  for (const item of editorial) {
    if (item.pilgrimage_slug && item.pilgrimage_slug !== pilgrimageSlug) continue
    const key = itemKey(item)
    const existing = merged.get(key)
    // Nieopublikowany szkic redakcyjny nie może przesłonić publicznej treści
    // wygenerowanej. Opublikowany rekord redakcyjny nadal ma pierwszeństwo.
    if (!existing || item.is_published === true || existing.is_published !== true) {
      merged.set(key, item)
    }
  }
  return [...merged.values()]
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Wywołanie API z ponowieniem po 429 - PocketBase limituje zapisy. */
export async function api(path, method, token, body, attempt = 0) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: token } : {}),
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  })
  if (response.status === 429 && attempt < 8) {
    const retryAfter = Number(response.headers.get('Retry-After'))
    await sleep((Number.isFinite(retryAfter) ? retryAfter : 1) * 1000)
    return api(path, method, token, body, attempt + 1)
  }
  if (response.status !== 200 && response.status !== 204) {
    const text = (await response.text()).slice(0, 300)
    throw new Error(`${method} ${path} -> ${response.status}: ${text}`)
  }
  return response.status === 204 ? null : response.json()
}

async function login() {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    try {
      const auth = await api('/api/collections/_superusers/auth-with-password', 'POST', null, {
        identity: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
      })
      return auth.token
    } catch (error) {
      if (!String(error.message).includes('429') || attempt === 8) throw error
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
  }
  throw new Error('Logowanie superusera nieudane.')
}

async function listAll(collection, token, filter, fields) {
  const items = []
  let page = 1
  let totalPages = 1
  do {
    const query = new URLSearchParams({
      page: String(page),
      perPage: '500',
      fields,
      ...(filter ? { filter } : {}),
    })
    const result = await api(`/api/collections/${collection}/records?${query}`, 'GET', token)
    items.push(...(result.items ?? []))
    totalPages = result.totalPages ?? 1
    page += 1
  } while (page <= totalPages)
  return items
}

async function hasMarker(token, pilgrimageId, version) {
  const filter = `pilgrimage = "${pilgrimageId}" && version = "${escapeFilterValue(version)}"`
  const query = new URLSearchParams({ perPage: '1', fields: 'id', filter })
  const result = await api(`/api/collections/content_imports/records?${query}`, 'GET', token)
  return (result.items ?? []).length > 0
}

async function upsertCollection(collection, token, pilgrimage, items) {
  const pilgrimageId = pilgrimage.id
  const existing = await listAll(
    collection,
    token,
    `pilgrimage = "${escapeFilterValue(pilgrimageId)}"`,
    'id,slug',
  )
  const ids = new Map(existing.map((record) => [record.slug, record.id]))
  let created = 0
  let updated = 0
  for (const item of items) {
    const payload = toPayload(item, pilgrimageId)
    const id = ids.get(item.slug)
    if (id) {
      await api(`/api/collections/${collection}/records/${id}`, 'PATCH', token, payload)
      updated += 1
    } else {
      await api(`/api/collections/${collection}/records`, 'POST', token, payload)
      created += 1
    }
  }
  const records = await listAll(
    collection,
    token,
    `pilgrimage = "${escapeFilterValue(pilgrimageId)}"`,
    'id,slug,verification_note',
  )
  const stale = recordsToPrune(
    records,
    items.map((item) => item.slug),
  )
  for (const record of stale) {
    await api(`/api/collections/${collection}/records/${record.id}`, 'DELETE', token)
  }
  if (stale.length > 0) {
    console.log(`[content] ${pilgrimage.slug}: usunięto ${stale.length} nieaktualnych rekordów`)
  }
  return { created, updated, pruned: stale.length }
}

async function importPilgrimage(token, pilgrimage, items, version) {
  if (await hasMarker(token, pilgrimage.id, version)) {
    console.log(`[content] ${pilgrimage.slug}: aktualne (wersja ${version})`)
    return
  }
  const songs = items.filter((item) => item.item_type === 'song')
  const prayers = items.filter((item) => item.item_type === 'prayer')
  const songStats = await upsertCollection('songs', token, pilgrimage, songs)
  const prayerStats = await upsertCollection('prayers', token, pilgrimage, prayers)
  await api('/api/collections/content_imports/records', 'POST', token, {
    pilgrimage: pilgrimage.id,
    version,
    imported_at: new Date().toISOString(),
    items: items.length,
  })
  console.log(
    `[content] ${pilgrimage.slug}: pieśni +${songStats.created}/~${songStats.updated}, ` +
      `modlitwy +${prayerStats.created}/~${prayerStats.updated} (wersja ${version})`,
  )
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.warn('[content] brak PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD - import pominięty.')
    return
  }

  const editorialRaw = readFileSync(join(CONTENT_DIR, 'catalog.json'), 'utf8')
  const generatedRaw = readFileSync(join(CONTENT_DIR, 'catalog.generated.json'), 'utf8')
  const editorial = JSON.parse(editorialRaw)
  const generated = JSON.parse(generatedRaw)
  const problems = [validateGeneratedCatalog(generated), validateGeneratedCatalog(editorial)]
    .filter((result) => !result.ok)
    .flatMap((result) => result.errors)
  if (problems.length > 0) {
    console.error(`[content] BŁĄD: ${problems.length} problemów w katalogu`)
    for (const error of problems.slice(0, 20)) console.error(` - ${error}`)
    process.exit(1)
  }

  const version = contentVersion([IMPORTER_VERSION, editorialRaw, generatedRaw])
  const token = await login()
  let pilgrimages = await listAll('pilgrimages', token, 'status = "published"', 'id,slug')
  if (SINGLE_PILGRIMAGE) {
    pilgrimages = pilgrimages.filter((pilgrimage) => pilgrimage.slug === SINGLE_PILGRIMAGE)
  }
  if (pilgrimages.length === 0) {
    console.warn('[content] brak opublikowanych pielgrzymek - import pominięty.')
    return
  }

  let failed = 0
  for (const pilgrimage of pilgrimages) {
    try {
      const items = itemsForPilgrimage(generated.items, editorial.items, pilgrimage.slug)
      await importPilgrimage(token, pilgrimage, items, version)
    } catch (error) {
      failed += 1
      console.error(`[content] ${pilgrimage.slug}: błąd importu: ${error.message}`)
    }
  }
  console.log(`[content] gotowe: ${pilgrimages.length - failed}/${pilgrimages.length} pielgrzymek`)
  if (failed > 0) process.exit(1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[content] ${error.message}`)
    process.exit(1)
  })
}

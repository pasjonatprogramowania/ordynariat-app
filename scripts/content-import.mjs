#!/usr/bin/env node
/**
 * Import rejestru treści do PocketBase (ADR-0018, issue #156).
 *
 * Domyślnie tryb `--dry-run`: waliduje cały plik i wypisuje raport, nic nie
 * zapisując. Zapis tylko z `--write`. Walidacja odbywa się PRZED pierwszym
 * zapisem, więc jeden błędny rekord nie zostawia połowy danych.
 *
 * Uruchomienie:
 *   npm run content:import -- --file apps/api/content/catalog.json
 *   npm run content:import -- --file apps/api/content/catalog.json --write
 *
 * Wymaga PB_URL, PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD (jak seed).
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadChordDictionary, validateCatalog } from './content-validate.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CATALOG = join(ROOT, 'apps', 'api', 'content', 'catalog.json')
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD

const args = process.argv.slice(2)
const fileArg = args.find((arg) => arg.startsWith('--file='))
const file = fileArg ? fileArg.slice('--file='.length) : DEFAULT_CATALOG
const write = args.includes('--write')
const dryRun = !write || args.includes('--dry-run')

async function api(path, method, token, body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: token } : {}),
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status !== 200) {
    const text = (await response.text()).slice(0, 300)
    throw new Error(`${method} ${path} -> ${response.status}: ${text}`)
  }
  return response.json()
}

async function login() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('Ustaw PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD (bez sekretów w komunikacie).')
  }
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

async function findPilgrimage(token, slug) {
  const filter = encodeURIComponent(`slug = '${slug.replace(/'/g, "\\'")}'`)
  const result = await api(`/api/collections/pilgrimages/records?filter=${filter}&perPage=1`, 'GET', token)
  if (!result.items || result.items.length === 0) {
    throw new Error(`Nie znaleziono pielgrzymki o slug "${slug}".`)
  }
  return result.items[0]
}

function provenancePayload(item) {
  return {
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
    license_status: item.license_status,
    license_code: item.license_code || '',
    license_url: item.license_url || '',
    attribution: item.attribution || '',
    verified_at: item.verified_at || '',
    verified_by: item.verified_by || '',
    verification_note: item.verification_note || '',
  }
}

function itemPayload(item, pilgrimageId) {
  const common = {
    pilgrimage: pilgrimageId,
    slug: item.slug,
    title: item.title,
    category: item.category || '',
    sort_order: item.sort_order ?? 0,
    is_published: item.is_published === true,
    ...provenancePayload(item),
  }
  if (item.item_type === 'song') {
    return {
      ...common,
      author: (item.author_text || '').slice(0, 120),
      tags: item.tags || [],
      lines: item.lines || [],
    }
  }
  return { ...common, subtitle: item.subtitle || '', body: item.body || '' }
}

async function upsert(collection, pilgrimageId, item, token) {
  const filter = encodeURIComponent(
    `pilgrimage = '${pilgrimageId}' && slug = '${item.slug.replace(/'/g, "\\'")}'`,
  )
  const existing = await api(
    `/api/collections/${collection}/records?filter=${filter}&perPage=1`,
    'GET',
    token,
  )
  const payload = itemPayload(item, pilgrimageId)
  if (existing.items && existing.items.length > 0) {
    await api(`/api/collections/${collection}/records/${existing.items[0].id}`, 'PATCH', token, payload)
    return 'updated'
  }
  await api(`/api/collections/${collection}/records`, 'POST', token, payload)
  return 'created'
}

async function main() {
  const catalog = JSON.parse(readFileSync(file, 'utf8'))
  const validation = validateCatalog(catalog, { chordDictionary: loadChordDictionary() })
  if (!validation.ok) {
    console.error(`content:import: ${validation.errors.length} błędów w ${file}`)
    for (const error of validation.errors) console.error(` - ${error}`)
    process.exit(1)
  }

  const report = { created: 0, updated: 0, accepted: 0, rejected: 0 }
  if (dryRun) {
    console.log(
      `content:import: DRY-RUN (${file}) - ${validation.counts.song} pieśni, ` +
        `${validation.counts.prayer} modlitw, ${validation.counts.published} do publikacji.`,
    )
    console.log('content:import: nic nie zapisano. Użyj --write, aby zapisać.')
    return
  }

  const token = await login()
  const pilgrimages = new Map()
  for (const item of catalog.items) {
    try {
      if (!pilgrimages.has(item.pilgrimage_slug)) {
        pilgrimages.set(item.pilgrimage_slug, await findPilgrimage(token, item.pilgrimage_slug))
      }
      const pilgrimage = pilgrimages.get(item.pilgrimage_slug)
      const collection = item.item_type === 'song' ? 'songs' : 'prayers'
      const action = await upsert(collection, pilgrimage.id, item, token)
      report[action] += 1
      report.accepted += 1
    } catch (error) {
      report.rejected += 1
      console.error(` - ${item.item_type}/${item.slug}: ${error.message}`)
    }
  }

  console.log(
    `content:import: utworzone=${report.created} zaktualizowane=${report.updated} ` +
      `odrzucone=${report.rejected}`,
  )
  if (report.rejected > 0) process.exit(1)
}

main().catch((error) => {
  console.error(`content:import: ${error.message}`)
  process.exit(1)
})

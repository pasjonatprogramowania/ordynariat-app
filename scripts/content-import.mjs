#!/usr/bin/env node
/**
 * Import rejestru treści do PocketBase (ADR-0018, issue #156).
 *
 * Domyślnie tryb `--dry-run`: waliduje cały plik i wypisuje raport, nic nie
 * zapisując. Zapis tylko z `--write`. Import jest all-or-nothing: najpierw
 * waliduje plik i sprawdza wszystkie rekordy w bazie, a błąd zapisu cofa
 * zmiany z dziennika (utworzone rekordy usuwa, zaktualizowane przywraca).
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
const fileIndex = args.indexOf('--file')
const fileValue = fileIndex !== -1 ? args[fileIndex + 1] : undefined
const file = fileArg
  ? fileArg.slice('--file='.length)
  : fileValue && !fileValue.startsWith('--')
    ? fileValue
    : DEFAULT_CATALOG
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
  if (response.status !== 200 && response.status !== 204) {
    const text = (await response.text()).slice(0, 300)
    throw Object.assign(new Error(`${method} ${path} -> ${response.status}: ${text}`), {
      status: response.status,
    })
  }
  if (response.status === 204) return null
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

async function lookupExisting(collection, pilgrimageId, slug, token) {
  const filter = encodeURIComponent(`pilgrimage = '${pilgrimageId}' && slug = '${slug.replace(/'/g, "\\'")}'`)
  return api(`/api/collections/${collection}/records?filter=${filter}&perPage=1`, 'GET', token)
}

function previousValues(record, payload) {
  const previous = {}
  for (const key of Object.keys(payload)) {
    if (record[key] !== undefined) previous[key] = record[key]
  }
  return previous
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
  const plan = []
  const failures = []
  for (const item of catalog.items) {
    const collection = item.item_type === 'song' ? 'songs' : 'prayers'
    try {
      if (!pilgrimages.has(item.pilgrimage_slug)) {
        try {
          pilgrimages.set(item.pilgrimage_slug, {
            record: await findPilgrimage(token, item.pilgrimage_slug),
          })
        } catch (error) {
          pilgrimages.set(item.pilgrimage_slug, { error })
        }
      }
      const cached = pilgrimages.get(item.pilgrimage_slug)
      if (cached.error) throw cached.error
      const existing = await lookupExisting(collection, cached.record.id, item.slug, token)
      plan.push({
        item,
        collection,
        existing: existing.items && existing.items.length > 0 ? existing.items[0] : null,
        payload: itemPayload(item, cached.record.id),
      })
    } catch (error) {
      failures.push(` - ${item.item_type}/${item.slug}: ${error.message}`)
    }
  }
  if (failures.length > 0) {
    console.error(`content:import: ${failures.length} błędów przed zapisem, nic nie zapisano.`)
    for (const line of failures) console.error(line)
    process.exitCode = 1
    return
  }

  const journal = []
  let failure = null
  for (const entry of plan) {
    // Wpis w dzienniku przed żądaniem: połączenie może się zerwać już po zapisie na serwerze.
    const change = {
      collection: entry.collection,
      id: entry.existing?.id,
      previous: entry.existing && previousValues(entry.existing, entry.payload),
      payload: entry.payload,
    }
    journal.push(change)
    try {
      if (entry.existing) {
        await api(
          `/api/collections/${entry.collection}/records/${entry.existing.id}`,
          'PATCH',
          token,
          entry.payload,
        )
        report.updated += 1
      } else {
        const created = await api(
          `/api/collections/${entry.collection}/records`,
          'POST',
          token,
          entry.payload,
        )
        change.id = created.id
        report.created += 1
      }
      report.accepted += 1
    } catch (error) {
      // 4xx = serwer odrzucił zapis, więc nie ma czego cofać.
      if (error.status >= 400 && error.status < 500) journal.pop()
      failure = { entry, error }
      break
    }
  }

  if (failure) {
    console.error(` - ${failure.entry.item.item_type}/${failure.entry.item.slug}: ${failure.error.message}`)
    const undoFailures = []
    for (const change of [...journal].reverse()) {
      try {
        if (change.previous) {
          await api(
            `/api/collections/${change.collection}/records/${change.id}`,
            'PATCH',
            token,
            change.previous,
          )
          continue
        }
        if (!change.id) {
          const { pilgrimage, slug } = change.payload
          const found = await lookupExisting(change.collection, pilgrimage, slug, token)
          change.id = found.items?.[0]?.id
        }
        if (change.id) {
          await api(`/api/collections/${change.collection}/records/${change.id}`, 'DELETE', token)
        }
      } catch (undoError) {
        undoFailures.push({ change, error: undoError })
      }
    }
    if (undoFailures.length > 0) {
      console.error('content:import: nie udało się cofnąć wszystkich zmian:')
      for (const { change, error: undoError } of undoFailures) {
        console.error(` - ${change.collection}/${change.id ?? change.payload.slug}: ${undoError.message}`)
      }
    }
    console.error(
      undoFailures.length > 0
        ? 'content:import: błąd zapisu, część rekordów została zmieniona.'
        : 'content:import: błąd zapisu, nic nie zostało zmienione.',
    )
    process.exitCode = 1
    return
  }

  console.log(
    `content:import: utworzone=${report.created} zaktualizowane=${report.updated} ` +
      `odrzucone=${report.rejected}`,
  )
  if (report.rejected > 0) process.exit(1)
}

main().catch((error) => {
  console.error(`content:import: ${error.message}`)
  process.exitCode = 1
})

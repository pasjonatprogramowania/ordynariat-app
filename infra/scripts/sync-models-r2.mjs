#!/usr/bin/env node
/**
 * ADR-0098: wgrywa obecne lustro modeli (`infra/models`, ADR-0082) do Cloudflare R2
 * przez `wrangler r2 object put`. Skrypt wymaga już zalogowanego wranglera lub
 * `CLOUDFLARE_API_TOKEN` w środowisku użytkownika — sam nie przechowuje sekretów.
 * Nie uruchamia się automatycznie; instrukcja: docs/architecture/operacje.md.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** Wrangler `r2 object put` przyjmuje pliki do 315 MB (ADR-0106); powyżej 300 MiB wgrywamy multipartem. */
export const WRANGLER_MAX_BYTES = 300 * 1024 * 1024

export function exceedsWranglerLimit(size) {
  return size > WRANGLER_MAX_BYTES
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_MANIFEST = join(ROOT, 'infra', 'models', 'manifest.txt')
const DEFAULT_DATA = join(ROOT, 'infra', 'models', 'data')

/** Parsuje manifest lustra: `<repo> <plik> [rewizja]` → klucz obiektu R2 (jak ścieżka `/models`). */
export function parseManifest(text) {
  const entries = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const [repo, file, revision = 'main'] = line.split(/\s+/)
    if (!repo || !file) throw new Error(`Niepoprawny wiersz manifestu: ${line}`)
    if (`${repo}${file}${revision}`.includes('..')) {
      throw new Error(`niebezpieczna ścieżka w manifeście: ${line}`)
    }
    const dir = revision === 'main' ? repo : `${repo}@${revision}`
    entries.push({ repo, file, revision, key: `${dir}/${file}` })
  }
  return entries
}

export function contentTypeFor(file) {
  const lower = file.toLowerCase()
  if (lower.endsWith('.json')) return 'application/json'
  if (lower.endsWith('.jinja')) return 'text/plain; charset=utf-8'
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8'
  return 'application/octet-stream'
}

export function buildWranglerCommand({
  bucket,
  key,
  file,
  contentType = 'application/octet-stream',
  cacheControl = CACHE_CONTROL,
  wranglerBin = process.env.WRANGLER_BIN || 'npx',
}) {
  const base = wranglerBin === 'npx' ? ['wrangler'] : []
  return {
    bin: wranglerBin,
    args: [
      ...base,
      'r2',
      'object',
      'put',
      `${bucket}/${key}`,
      '--file',
      file,
      '--content-type',
      contentType,
      '--cache-control',
      cacheControl,
      '--remote',
    ],
  }
}

const USAGE =
  'Użycie: node infra/scripts/sync-models-r2.mjs --bucket <nazwa-bucketa> [--prefix models] [--dry-run]'

function parseArgs(argv) {
  const options = { bucket: '', prefix: '', dryRun: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--bucket') options.bucket = String(argv[++i] ?? '').trim()
    else if (arg === '--prefix') options.prefix = String(argv[++i] ?? '').replace(/^\/+|\/+$/g, '')
    else throw new Error(`Nieznany argument: ${arg}`)
  }
  return options
}

function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(USAGE)
    return 2
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }
  if (!options.bucket) {
    console.error('Brak --bucket.')
    console.error(USAGE)
    return 2
  }

  const entries = parseManifest(readFileSync(DEFAULT_MANIFEST, 'utf8'))
  let uploaded = 0
  let skipped = 0
  let failed = 0
  for (const entry of entries) {
    const source = join(DEFAULT_DATA, entry.key)
    if (!existsSync(source)) {
      console.warn(`pomijam brakujący plik lokalny: ${entry.key}`)
      skipped += 1
      continue
    }
    const { size } = statSync(source)
    if (exceedsWranglerLimit(size)) {
      console.warn(
        `pomijam ${entry.key} (${size} B > 300 MiB) — wgraj multipartem: rclone copyto "${source}" r2:<bucket>/${entry.key}`,
      )
      skipped += 1
      continue
    }
    const key = options.prefix ? `${options.prefix}/${entry.key}` : entry.key
    const cmd = buildWranglerCommand({
      bucket: options.bucket,
      key,
      file: source,
      contentType: contentTypeFor(entry.file),
    })
    if (options.dryRun) {
      console.log(`[dry-run] ${cmd.bin} ${cmd.args.join(' ')}`)
      continue
    }
    // Powłoka tylko na Windows (npx to plik .cmd); argumenty podaje operator skryptu i manifest w repo.
    // nosemgrep: javascript.lang.security.audit.spawn-shell-true, javascript.lang.security.detect-child-process
    const result = spawnSync(cmd.bin, cmd.args, {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if (result.status !== 0) {
      console.error(`błąd wgrywania ${key}`)
      failed += 1
      continue
    }
    uploaded += 1
  }
  console.log(`R2: wysłano ${uploaded}, pominięto ${skipped}, błędy ${failed}`)
  return failed > 0 ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2))
}

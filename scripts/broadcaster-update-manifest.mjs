// Manifest aktualizacji aplikacji nadawcy (ADR-0118, #618).
// Bez zależności: tylko node:fs, node:path i node:url.
//
// Tauri updater wymaga statycznego JSON { version, notes, pub_date, platforms }.
// Klucze platform mają rodzaj paczki (`windows-x86_64-nsis`, ...), bo ogólny
// `windows-x86_64` podałby instalator NSIS instalacji z MSI, a AppImage instalacji z deb.
//
// Użycie: node scripts/broadcaster-update-manifest.mjs --version <x.y.z> --repo <owner/name>
//   --tag <tag wydania z paczkami> --assets-dir <katalog z plikami *.sig>
//   [--notes <tekst>] [--pub-date <ISO>] [--out <latest.json>] [--current <istniejący latest.json>]
// Gdy --current ma wersję nowszą lub równą, manifest nie jest zapisywany (wydania nie cofają wersji).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Tylko te klucze trafiają do manifestu; kolejność stała dla czytelnych diffów.
export const PLATFORM_KEYS = ['windows-x86_64-nsis', 'linux-x86_64-appimage', 'darwin-aarch64-app']

// Kolejność ważna: `.app.tar.gz` przed pozostałymi sufiksami.
const PLATFORM_BY_SUFFIX = [
  ['.app.tar.gz', 'darwin-aarch64-app'],
  ['.appimage', 'linux-x86_64-appimage'],
  ['.exe', 'windows-x86_64-nsis'],
]

function platformFor(assetName) {
  const lower = assetName.toLowerCase()
  const found = PLATFORM_BY_SUFFIX.find(([suffix]) => lower.endsWith(suffix))
  return found ? found[1] : null
}

function assetUrl(repo, tag, assetName) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`
}

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(version).trim())
  if (!match) throw new Error(`nieprawidłowa wersja SemVer: ${version}`)
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  }
}

function comparePre(a, b) {
  // Brak przedrostka = wersja stabilna, nowsza od każdej wersji wstępnej.
  if (a.length === 0 || b.length === 0) return (a.length === 0) - (b.length === 0)
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i]
    const y = b[i]
    if (x === y) continue
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) return Number(x) > Number(y) ? 1 : -1
    if (xNum !== yNum) return xNum ? -1 : 1
    return x > y ? 1 : -1
  }
  return a.length - b.length
}

/** Czy `candidate` jest nowszą wersją SemVer niż `current` (do decyzji o publikacji manifestu). */
export function isNewerVersion(candidate, current) {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  for (let i = 0; i < 3; i += 1) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i]
  }
  return comparePre(a.pre, b.pre) > 0
}

/**
 * Buduje statyczny manifest Tauri.
 * @param {{ version: string, notes?: string, pubDate: string, repo: string, tag: string,
 *   assets: Array<{ name: string, signature: string }> }} input
 *   `assets` to paczki wydania (nazwa pliku, treść pliku `.sig`).
 * @returns {{ version: string, notes: string, pub_date: string,
 *   platforms: Record<string, { signature: string, url: string }> }}
 */
export function buildManifest({ version, notes = '', pubDate, repo, tag, assets }) {
  if (!version) throw new Error('brak wersji manifestu')
  if (!repo) throw new Error('brak repozytorium manifestu')
  if (!tag) throw new Error('brak tagu wydania manifestu')
  const byPlatform = new Map()
  for (const asset of assets) {
    const name = String(asset.name).replace(/\.sig$/i, '')
    const platform = platformFor(name)
    if (!platform) continue
    byPlatform.set(platform, { signature: String(asset.signature).trim(), url: assetUrl(repo, tag, name) })
  }
  const missing = PLATFORM_KEYS.filter((platform) => !byPlatform.has(platform))
  if (missing.length > 0) throw new Error(`brak podpisu dla platformy: ${missing.join(', ')}`)
  const platforms = {}
  for (const platform of PLATFORM_KEYS) platforms[platform] = byPlatform.get(platform)
  return { version, notes, pub_date: pubDate, platforms }
}

function readArg(args, name) {
  const index = args.indexOf(name)
  return index === -1 ? undefined : args[index + 1]
}

function readAssets(dir) {
  return readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith('.sig'))
    .map((file) => ({
      name: file.slice(0, -'.sig'.length),
      signature: readFileSync(join(dir, file), 'utf8').trim(),
    }))
}

const isMainModule =
  process.argv[1] &&
  relative(ROOT, process.argv[1]).replaceAll('\\', '/') === 'scripts/broadcaster-update-manifest.mjs'

/**
 * Czyta opublikowany manifest. Brak pliku, uszkodzony JSON albo brak wersji
 * traktuje jak brak manifestu (ostrzega), żeby kolejne wydanie naprawiło stan
 * zamiast blokować się na zawsze na złym pliku.
 * @param {string | undefined} path
 * @returns {{ version: string } | null}
 */
export function readCurrentManifest(path) {
  if (!path || !existsSync(path)) return null
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    console.warn(`uwaga: nieczytelny manifest ${path} (${error.message}) - traktuję jak brak`)
    return null
  }
  if (typeof parsed?.version !== 'string' || parsed.version === '') {
    console.warn(`uwaga: manifest ${path} bez wersji - traktuję jak brak`)
    return null
  }
  return parsed
}

if (isMainModule) {
  const args = process.argv.slice(2)
  const version = readArg(args, '--version')
  const repo = readArg(args, '--repo')
  const tag = readArg(args, '--tag')
  const assetsDir = readArg(args, '--assets-dir')
  if (!version || !repo || !tag || !assetsDir) {
    console.error(
      'Użycie: node scripts/broadcaster-update-manifest.mjs --version <x.y.z> --repo <owner/name> --tag <tag> --assets-dir <katalog> [--notes <tekst>] [--pub-date <ISO>] [--out <plik>] [--current <plik>]',
    )
    process.exit(2)
  }
  const current = readCurrentManifest(readArg(args, '--current'))
  if (current && !isNewerVersion(version, current.version)) {
    console.error(`pominięto: ${version} nie jest nowsza niż opublikowana ${current.version}`)
    process.exit(0)
  }
  const json = `${JSON.stringify(
    buildManifest({
      version,
      notes: readArg(args, '--notes') ?? '',
      pubDate: readArg(args, '--pub-date') ?? new Date().toISOString(),
      repo,
      tag,
      assets: readAssets(assetsDir),
    }),
    null,
    2,
  )}\n`
  const out = readArg(args, '--out')
  if (out) writeFileSync(out, json)
  else process.stdout.write(json)
}

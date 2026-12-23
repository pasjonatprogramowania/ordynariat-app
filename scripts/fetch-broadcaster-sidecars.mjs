#!/usr/bin/env node
/**
 * Pobiera sidecary aplikacji nadawcy (cloudflared, ffmpeg) według manifestu
 * `apps/broadcaster-desktop/sidecars-manifest.json` i zapisuje je w
 * `apps/broadcaster-desktop/src-tauri/binaries` w formacie nazw oczekiwanym
 * przez `bundle.externalBin` Tauri (`<binary>-<target>[-.exe]`).
 *
 * Uruchomienie:
 *   node scripts/fetch-broadcaster-sidecars.mjs --validate
 *   node scripts/fetch-broadcaster-sidecars.mjs --target x86_64-unknown-linux-gnu
 *   node scripts/fetch-broadcaster-sidecars.mjs --target aarch64-apple-darwin \
 *     --write-tauri-config apps/broadcaster-desktop/src-tauri/tauri.release.local.conf.json
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const DEFAULT_MANIFEST = join(ROOT, 'apps', 'broadcaster-desktop', 'sidecars-manifest.json')
export const DEFAULT_OUT_DIR = join(ROOT, 'apps', 'broadcaster-desktop', 'src-tauri', 'binaries')
export const SUPPORTED_FORMATS = ['raw', 'tgz', 'zip', 'tar.xz']

const fail = (message) => {
  throw new Error(message)
}

const isFilled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * Sprawdza kompletność manifestu: wersja, licencja i każde pole wpisu
 * docelowego (url https, SHA-256, format, nazwa binarki).
 */
export const validateManifest = (manifest) => {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('Manifest: oczekiwano obiektu głównego.')
  }
  const sidecars = manifest.sidecars
  if (!sidecars || typeof sidecars !== 'object' || Object.keys(sidecars).length === 0) {
    fail('Manifest: brak niepustej sekcji "sidecars".')
  }

  for (const [name, sidecar] of Object.entries(sidecars)) {
    if (!isFilled(sidecar?.version)) fail(`Manifest: ${name} bez "version".`)
    if (!isFilled(sidecar?.license)) fail(`Manifest: ${name} bez "license".`)
    if (sidecar.source !== undefined && !sidecar.source.startsWith('https://')) {
      fail(`Manifest: ${name} "source" musi być adresem https://.`)
    }
    const targets = sidecar?.targets
    if (!targets || typeof targets !== 'object' || Object.keys(targets).length === 0) {
      fail(`Manifest: ${name} bez niepustej mapy "targets".`)
    }

    for (const [target, entry] of Object.entries(targets)) {
      const where = `${name} (${target})`
      if (!isFilled(entry?.url) || !entry.url.startsWith('https://')) {
        fail(`Manifest: ${where} "url" musi być adresem https://.`)
      }
      if (!isFilled(entry?.sha256) || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
        fail(`Manifest: ${where} ma niepoprawny "sha256" (oczekiwano 64 małych znaków hex).`)
      }
      if (!SUPPORTED_FORMATS.includes(entry?.format)) {
        fail(`Manifest: ${where} "format" musi być jednym z: ${SUPPORTED_FORMATS.join(', ')}.`)
      }
      if (!isFilled(entry?.binary)) fail(`Manifest: ${where} bez "binary".`)
      if (entry.version !== undefined && !isFilled(entry.version)) {
        fail(`Manifest: ${where} "version" nie może być puste.`)
      }
      if (entry.license !== undefined && !isFilled(entry.license)) {
        fail(`Manifest: ${where} "license" nie może być puste.`)
      }
      if (entry.source !== undefined && (!isFilled(entry.source) || !entry.source.startsWith('https://'))) {
        fail(`Manifest: ${where} "source" musi być adresem https://.`)
      }
    }
  }
  return true
}

/** Nazwa pliku sidecara, którą Tauri dopasowuje do `externalBin`. */
export const sidecarFileName = (binary, target) =>
  target.includes('windows') ? `${binary}-${target}.exe` : `${binary}-${target}`

/** Liczy SHA-256 pliku i rzuca błąd, gdy nie zgadza się z manifestem. */
export const verifySha256 = (filePath, expected) => {
  const actual = createHash('sha256').update(readFileSync(filePath)).digest('hex')
  if (actual !== expected) {
    fail(`Niezgodny SHA-256 dla ${filePath}: oczekiwano ${expected}, otrzymano ${actual}.`)
  }
  return actual
}

const download = async (url, destination) => {
  const response = await fetch(url)
  if (!response.ok) fail(`Pobranie ${url} nie powiodło się: HTTP ${response.status}.`)
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()))
}

const extractArchive = (archive, format, destination) => {
  mkdirSync(destination, { recursive: true })
  if (format === 'zip' && process.platform === 'win32') {
    // Ścieżki przez zmienne środowiskowe: brak wstrzykiwania do skryptu PowerShell.
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Expand-Archive -LiteralPath $env:SIDECAR_ARCHIVE -DestinationPath $env:SIDECAR_DEST -Force',
      ],
      {
        env: { ...process.env, SIDECAR_ARCHIVE: archive, SIDECAR_DEST: destination },
        stdio: ['ignore', 'inherit', 'inherit'],
      },
    )
    return
  }
  // raw nie trafia tutaj; tgz/zip/tar.xz rozpakowuje systemowy tar (bsdtar na Windows/macOS, GNU tar na Linux).
  execFileSync('tar', ['-xf', archive, '-C', destination], {
    stdio: ['ignore', 'inherit', 'inherit'],
  })
}

const findBinary = (directory, binary) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      const found = findBinary(fullPath, binary)
      if (found) return found
    } else if (entry.name === binary || entry.name === `${binary}.exe`) {
      return fullPath
    }
  }
  return null
}

/**
 * Pobiera i weryfikuje sidecary dla jednego targetu. Suma SHA-256 jest
 * sprawdzana przed rozpakowaniem i zapisem docelowym, więc nieudane pobranie
 * nigdy nie zostawia uszkodzonego pliku w `outDir`.
 */
export const fetchSidecars = async ({ manifest, target, outDir, dryRun = false }) => {
  if (!isFilled(target)) fail('Brak targetu (--target <triple>).')
  const workDir = mkdtempSync(join(tmpdir(), 'broadcaster-sidecars-'))
  const placed = []
  try {
    for (const [name, sidecar] of Object.entries(manifest.sidecars)) {
      const entry = sidecar.targets?.[target]
      if (!entry) {
        console.warn(`Pomijam ${name}: brak wpisu dla ${target}.`)
        continue
      }
      const destination = join(outDir, sidecarFileName(entry.binary, target))
      const version = entry.version ?? sidecar.version
      if (dryRun) {
        console.log(`[dry-run] ${name} ${version}: ${entry.url} -> ${destination}`)
        continue
      }

      const archive = join(workDir, `${name}.${entry.format}`)
      await download(entry.url, archive)
      verifySha256(archive, entry.sha256)

      let source = archive
      if (entry.format !== 'raw') {
        const extracted = join(workDir, `${name}-extracted`)
        extractArchive(archive, entry.format, extracted)
        source = findBinary(extracted, entry.binary)
        if (!source) fail(`Nie znaleziono binarki "${entry.binary}" w archiwum ${name}.`)
      }

      mkdirSync(outDir, { recursive: true })
      copyFileSync(source, destination)
      if (process.platform !== 'win32') chmodSync(destination, 0o755)
      placed.push({ name, binary: entry.binary, version, file: destination })
      console.log(`OK ${name} ${version} -> ${destination}`)
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }

  if (placed.length === 0 && !dryRun) {
    fail(`Nie pobrano żadnego sidecara dla targetu ${target} — sprawdź manifest.`)
  }
  return placed
}

/** Zapisuje overlay Tauri z `externalBin` tylko dla faktycznie pobranych binarek. */
export const writeTauriConfig = (configPath, outDir, placed) => {
  const configDir = dirname(resolve(configPath))
  const externalBin = [...new Set(placed.map((entry) => entry.binary))].map((binary) =>
    relative(configDir, join(resolve(outDir), binary))
      .split(sep)
      .join('/'),
  )
  const content = `${JSON.stringify({ bundle: { externalBin } }, null, 2)}\n`
  writeFileSync(configPath, content)
  console.log(`Zapisano ${configPath}: externalBin = ${externalBin.join(', ')}`)
}

const parseArgs = (argv) => {
  const options = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--validate') options.validate = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--target') options.target = argv[++index]
    else if (arg === '--out-dir') options.outDir = argv[++index]
    else if (arg === '--manifest') options.manifest = argv[++index]
    else if (arg === '--write-tauri-config') options.writeTauriConfig = argv[++index]
    else fail(`Nieznany argument: ${arg}`)
  }
  return options
}

const main = async () => {
  const options = parseArgs(process.argv.slice(2))
  const manifestPath = resolve(ROOT, options.manifest ?? DEFAULT_MANIFEST)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  validateManifest(manifest)

  if (options.validate) {
    console.log(`Manifest OK: ${manifestPath}`)
    return
  }
  if (!options.target) fail('Brak --target <triple>.')

  const outDir = resolve(ROOT, options.outDir ?? DEFAULT_OUT_DIR)
  const placed = await fetchSidecars({
    manifest,
    target: options.target,
    outDir,
    dryRun: options.dryRun,
  })
  if (options.writeTauriConfig && !options.dryRun) {
    writeTauriConfig(resolve(ROOT, options.writeTauriConfig), outDir, placed)
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((error) => {
    console.error(`BŁĄD: ${error.message}`)
    process.exit(1)
  })
}

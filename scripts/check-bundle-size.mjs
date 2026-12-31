#!/usr/bin/env node
/**
 * Kontrola budżetu initial JS na podstawie manifestu Vite (P-08).
 *
 * Sumuje gzip plików wejścia (`index.html`) i jego importów statycznych.
 * Dynamiczne chunki (mapa, śpiewnik) nie wchodzą do initial.
 *
 * Sprawdza też, czy paczki nie mają bloków `static {}`, których nie zna Safari 15 (ADR-0165).
 *
 * Użycie: node scripts/check-bundle-size.mjs [katalog-dist]
 * Kod wyjścia: 0 = budżet dotrzymany, 1 = przekroczenie, nieznana składnia lub brak buildu.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const INITIAL_JS_LIMIT_BYTES = 275 * 1024 // ADR-0094

/** Ciężkie moduły trzecie, które nigdy nie mogą trafić do start JS. */
export const FORBIDDEN_START_MODULES = ['leaflet', 'svguitar', 'pdf', 'html5-qrcode']

/**
 * Nazwy chunków startowych pochodzących z zabronionych modułów (bez rozróżniania wielkości liter).
 * @param {Array<{ file: string, bytes: number } | string>} files
 * @returns {string[]}
 */
export const findForbiddenStartChunks = (files) =>
  files
    .map((item) => (typeof item === 'string' ? item : item.file))
    .filter((file) => FORBIDDEN_START_MODULES.some((module) => file.toLowerCase().includes(module)))

/**
 * Pliki z blokiem `static {}` w klasie: Safari 15 odrzuca taki plik w całości.
 * @param {Array<{ file: string, code: string }>} files
 * @returns {string[]}
 */
export const findStaticBlocks = (files) =>
  files.filter(({ code }) => /\bstatic\s*\{/.test(code)).map(({ file }) => file)

const collectFiles = (manifest, key, seen, files) => {
  if (seen.has(key)) return
  seen.add(key)
  const entry = manifest[key]
  if (!entry) return
  if (entry.file && !files.includes(entry.file)) files.push(entry.file)
  for (const imported of entry.imports ?? []) collectFiles(manifest, imported, seen, files)
}

const loadManifest = (distDir) => {
  const manifestPath = join(distDir, '.vite', 'manifest.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`Brak manifestu Vite: ${manifestPath} - najpierw uruchom build.`)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry)
  if (!entryKey) throw new Error('Manifest Vite nie zawiera wejścia (isEntry).')
  return { manifest, entryKey }
}

const gzipFiles = (distDir, fileNames) => {
  const files = fileNames.map((file) => ({
    file,
    bytes: gzipSync(readFileSync(join(distDir, file))).length,
  }))
  return { files, totalBytes: files.reduce((sum, item) => sum + item.bytes, 0) }
}

/**
 * Liczy rozmiar gzip wejścia i jego importów statycznych (krytyczna ścieżka HTML).
 * @returns {{ files: Array<{ file: string, bytes: number }>, totalBytes: number }}
 */
export const computeInitialJs = (distDir = join(ROOT, 'apps', 'web', 'dist')) => {
  const { manifest, entryKey } = loadManifest(distDir)
  const fileNames = []
  collectFiles(manifest, entryKey, new Set(), fileNames)
  return gzipFiles(distDir, fileNames)
}

/**
 * Start JS: wejście + chunki startowe ładowane dynamicznie z wejścia
 * (np. `bootstrap`) wraz z ich importami statycznymi. Leniwe widoki nie wchodzą.
 */
export const computeStartJs = (distDir = join(ROOT, 'apps', 'web', 'dist')) => {
  const { manifest, entryKey } = loadManifest(distDir)
  const fileNames = []
  const seen = new Set()
  collectFiles(manifest, entryKey, seen, fileNames)
  for (const imported of manifest[entryKey].dynamicImports ?? []) {
    collectFiles(manifest, imported, seen, fileNames)
  }
  return gzipFiles(distDir, fileNames)
}

const kb = (bytes) => (bytes / 1024).toFixed(1)

const main = () => {
  const distDir = resolve(process.argv[2] ?? join(ROOT, 'apps', 'web', 'dist'))
  const initial = computeInitialJs(distDir)
  const start = computeStartJs(distDir)
  console.log('Initial JS (gzip, HTML):')
  for (const item of initial.files) console.log(`  ${item.file.padEnd(48)} ${kb(item.bytes).padStart(8)} kB`)
  console.log(`  ${'RAZEM'.padEnd(48)} ${kb(initial.totalBytes).padStart(8)} kB`)
  console.log('Start JS (gzip, do interaktywności):')
  for (const item of start.files) console.log(`  ${item.file.padEnd(48)} ${kb(item.bytes).padStart(8)} kB`)
  console.log(
    `  ${'RAZEM'.padEnd(48)} ${kb(start.totalBytes).padStart(8)} kB / ${kb(INITIAL_JS_LIMIT_BYTES)} kB`,
  )
  if (start.totalBytes > INITIAL_JS_LIMIT_BYTES) {
    console.error(
      `PRZEKROCZONO budżet initial JS: ${kb(start.totalBytes)} kB > ${kb(INITIAL_JS_LIMIT_BYTES)} kB`,
    )
    process.exitCode = 1
  }
  const forbidden = findForbiddenStartChunks(start.files)
  if (forbidden.length) {
    console.error(`PRZEKROCZONO strażnik chunków startowych: ${forbidden.join(', ')}`)
    process.exitCode = 1
  }
  const scripts = readdirSync(distDir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.js'))
    .map((file) => ({ file, code: readFileSync(join(distDir, file), 'utf8') }))
  const staticBlocks = findStaticBlocks(scripts)
  if (staticBlocks.length) {
    console.error(
      `Safari 15 nie wczyta plików z blokiem static {}: ${staticBlocks.join(', ')}. ` +
        'Sprawdź build.target w apps/web/vite.config.ts (ADR-0165).',
    )
    process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()

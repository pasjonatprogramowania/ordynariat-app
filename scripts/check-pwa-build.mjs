#!/usr/bin/env node
/**
 * Bramka PWA: sprawdza, że build wygenerował service worker i manifest
 * oraz że precache zawiera assety JS, CSS i fonty (P-01, P-02).
 *
 * Uruchomienie: `npm run build -w @ordynariat/web && node scripts/check-pwa-build.mjs [katalog-dist]`
 * Bez argumentu sprawdza apps/web/dist; argument pozwala testować fixturami (#398).
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = process.argv[2] ? resolve(process.argv[2]) : join(root, 'apps', 'web', 'dist')

const fail = (message) => {
  console.error(`BŁĄD PWA: ${message}`)
  process.exit(1)
}

const swPath = join(dist, 'sw.js')
const manifestPath = join(dist, 'manifest.webmanifest')

if (!existsSync(swPath)) fail('brak dist/sw.js — service worker nie został wygenerowany.')
if (!existsSync(manifestPath)) fail('brak dist/manifest.webmanifest — manifest nie został wygenerowany.')

const sw = readFileSync(swPath, 'utf8')
// injectManifest minifikuje manifest precache do JSON (`"url":"..."`),
// generateSW używał `url:"..."` - obsługujemy oba warianty.
const urls = [...sw.matchAll(/["']?url["']?\s*:\s*["']([^"']+)["']/g)].map((match) => match[1])

if (urls.length === 0) fail('precache w dist/sw.js jest pusty.')

const count = (extension) => urls.filter((url) => url.endsWith(extension)).length
const js = count('.js')
const css = count('.css')
const woff2 = count('.woff2')

if (js === 0) fail('precache nie zawiera żadnego pliku .js.')
if (css === 0) fail('precache nie zawiera żadnego pliku .css.')
if (woff2 === 0) fail('precache nie zawiera żadnego pliku .woff2 (offline bez fontów).')

console.log(`PWA OK: precache ${urls.length} plików (JS: ${js}, CSS: ${css}, WOFF2: ${woff2}).`)

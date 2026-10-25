#!/usr/bin/env node
/**
 * Weryfikacja ikon PWA (P-06): istnienie, wymiary z nagłówka PNG i różnica
 * między ikoną maskowalną a zwykłą 512.
 *
 * Użycie: node scripts/check-icons.mjs
 * Kod wyjścia: 0 = wszystkie ikony poprawne, 1 = brak lub złe wymiary.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ICONS_DIR = join(ROOT, 'apps', 'web', 'public', 'icons')

const REQUIRED = [
  ['icon-96.png', 96, 96],
  ['icon-180.png', 180, 180],
  ['icon-192.png', 192, 192],
  ['icon-512.png', 512, 512],
  ['icon-maskable-512.png', 512, 512],
]

const pngSize = (path) => {
  const header = readFileSync(path)
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
}

let failed = false
for (const [name, width, height] of REQUIRED) {
  const path = join(ICONS_DIR, name)
  if (!existsSync(path)) {
    console.error(`BRAK: ${name}`)
    failed = true
    continue
  }
  const size = pngSize(path)
  if (size.width !== width || size.height !== height) {
    console.error(`ZŁE WYMIARY: ${name} - ${size.width}x${size.height}, oczekiwano ${width}x${height}`)
    failed = true
    continue
  }
  console.log(`OK ${name.padEnd(24)} ${size.width}x${size.height}`)
}

const regular = join(ICONS_DIR, 'icon-512.png')
const maskable = join(ICONS_DIR, 'icon-maskable-512.png')
if (existsSync(regular) && existsSync(maskable)) {
  const same = Buffer.compare(readFileSync(regular), readFileSync(maskable)) === 0
  console.log(`${same ? 'BŁĄD' : 'OK'} maskowalna różni się od zwykłej 512`)
  if (same) failed = true
}

if (failed) process.exitCode = 1

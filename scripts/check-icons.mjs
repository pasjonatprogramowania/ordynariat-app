#!/usr/bin/env node
/**
 * Weryfikacja ikon PWA (P-06, #704): istnienie, wymiary, nieprzezroczyste tło,
 * bezpieczna strefa ikony maskowalnej i jednobarwna ikona paska powiadomień.
 *
 * Użycie: node scripts/check-icons.mjs
 * Kod wyjścia: 0 = wszystkie ikony poprawne, 1 = co najmniej jeden błąd.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from './lib/png.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ICONS_DIR = join(ROOT, 'apps', 'web', 'public', 'icons')

/** Nazwa pliku i bok kwadratu w pikselach. */
export const REQUIRED = [
  ['icon-96.png', 96],
  ['icon-180.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['icon-maskable-512.png', 512],
  ['badge-96.png', 96],
]

/** Ikony są w precache, więc każdy bajt pobiera każdy pielgrzym. */
const MAX_BYTES = 12_000
/** Promień bezpiecznego koła ikony maskowalnej (średnica 80% boku). */
const SAFE_RADIUS = 0.4
/** Od tej wysokości droga schodzi pod dolną krawędź, więc maska może ją przyciąć. */
const ROAD_EXIT = 0.8

const isOpaque = ({ rgba }) => rgba.every((value, i) => i % 4 !== 3 || value === 255)

/** Liczba jasnych pikseli znaku poza bezpiecznym kołem, bez dolnego wylotu drogi. */
const outsideSafeZone = ({ width, rgba }) => {
  let count = 0
  for (let y = 0; y < width * ROAD_EXIT; y++) {
    for (let x = 0; x < width; x++) {
      const isMark = rgba[(y * width + x) * 4] > 160
      const distance = Math.hypot(x + 0.5 - width / 2, y + 0.5 - width / 2)
      if (isMark && distance > width * SAFE_RADIUS) count++
    }
  }
  return count
}

/** Android bierze z `badge` tylko kanał alfa: kolor lub pełne tło dają białą plamę. */
const badgeError = ({ rgba }) => {
  let visible = 0
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue
    if (rgba[i] !== 255 || rgba[i + 1] !== 255 || rgba[i + 2] !== 255) return 'nie jest biała'
    if (rgba[i + 3] > 127) visible++
  }
  const coverage = visible / (rgba.length / 4)
  if (coverage < 0.1 || coverage > 0.6) return `znak zajmuje ${Math.round(coverage * 100)}% pola`
  return null
}

/** Sprawdza katalog ikon i zwraca listę błędów (pusta = wszystko w porządku). */
export function checkIcons(dir = ICONS_DIR) {
  const errors = []
  for (const [name, side] of REQUIRED) {
    const path = join(dir, name)
    if (!existsSync(path)) {
      errors.push(`BRAK: ${name}`)
      continue
    }
    const bytes = readFileSync(path)
    let image
    try {
      image = decodePng(bytes)
    } catch (error) {
      errors.push(`ZŁY PLIK: ${name} - ${error.message}`)
      continue
    }
    if (image.width !== side || image.height !== side) {
      errors.push(`ZŁE WYMIARY: ${name} - ${image.width}x${image.height}, oczekiwano ${side}x${side}`)
      continue
    }
    if (bytes.length > MAX_BYTES) errors.push(`ZA DUŻY PLIK: ${name} - ${bytes.length} B`)
    if (name.startsWith('badge-')) {
      const error = badgeError(image)
      if (error) errors.push(`ZŁA IKONA PASKA: ${name} - ${error}`)
    } else if (!isOpaque(image)) {
      errors.push(`PRZEZROCZYSTE TŁO: ${name}`)
    }
    if (name.includes('maskable')) {
      const outside = outsideSafeZone(image)
      if (outside > 0) errors.push(`POZA BEZPIECZNYM KOŁEM: ${name} - ${outside} px znaku`)
    }
  }
  return errors
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkIcons()
  for (const error of errors) console.error(error)
  if (errors.length > 0) process.exitCode = 1
  else for (const [name, side] of REQUIRED) console.log(`OK ${name.padEnd(24)} ${side}x${side}`)
}

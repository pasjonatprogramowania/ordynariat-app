#!/usr/bin/env node
/**
 * Generator ikon PWA z jednego źródła (P-06, #704): `apps/web/assets/app-icon.svg`.
 *
 * Rasteryzuje Chromium z Playwrighta, który repo ma już do testów E2E, a pliki
 * zapisuje własny koder PNG. Skrypt uruchamia się ręcznie po zmianie znaku; wynik
 * jest commitowany, więc build i CI nie potrzebują przeglądarki.
 *
 * Użycie: node apps/web/scripts/gen-icons.mjs && node scripts/check-icons.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { encodePng } from '../../../scripts/lib/png.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'public', 'icons')
const source = readFileSync(join(ROOT, 'assets', 'app-icon.svg'), 'utf8')

/** Treść elementu `<path>` o podanym `id`. */
const layer = (id) => {
  const match = source.match(new RegExp(`<path id="${id}"[^>]*/>`))
  if (!match) throw new Error(`Brak warstwy "${id}" w app-icon.svg`)
  return match[0]
}
const svg = (viewBox, content) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${content}</svg>`

const icon = source
// 87,5% mieści krzyż w kole o średnicy 80%; tło zostaje pełne aż do krawędzi.
const maskable = svg(
  '0 0 512 512',
  `${layer('sky')}<g transform="translate(32 32) scale(.875)">${layer('hill')}${layer('mark')}</g>`,
)
// Pasek powiadomień Androida bierze tylko kanał alfa: sam znak, biały, droga ucięta w kadrze.
const badge = svg(
  '32 37 448 448',
  `<clipPath id="frame"><path d="M0 0h512v469H0z"/></clipPath>
  <g clip-path="url(#frame)">${layer('mark').replace(/fill="[^"]+"/, 'fill="#fff"')}</g>`,
)

const ICONS = [
  ['icon-96.png', 96, icon],
  ['icon-180.png', 180, icon],
  ['icon-192.png', 192, icon],
  ['icon-512.png', 512, icon],
  ['icon-maskable-512.png', 512, maskable],
  ['badge-96.png', 96, badge],
]

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  for (const [name, size, markup] of ICONS) {
    const pixels = await page.evaluate(
      async ({ markup, size }) => {
        const image = new Image(size, size)
        image.src = `data:image/svg+xml,${encodeURIComponent(markup)}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0, size, size)
        return Array.from(context.getImageData(0, 0, size, size).data)
      },
      { markup, size },
    )
    const png = encodePng(size, size, pixels)
    writeFileSync(join(OUT_DIR, name), png)
    console.log(`${name.padEnd(24)} ${size}x${size} ${png.length} B`)
  }
} finally {
  await browser.close()
}

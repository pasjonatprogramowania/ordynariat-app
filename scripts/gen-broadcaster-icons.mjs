#!/usr/bin/env node
/**
 * Generator ikon aplikacji nadawcy (#706): znak z `apps/web/assets/app-icon.svg`
 * i fale nadawania po obu stronach krzyża.
 *
 * Uruchamiany ręcznie po zmianie znaku; pliki są commitowane, więc build
 * instalatorów nie potrzebuje przeglądarki.
 *
 * Użycie: node scripts/gen-broadcaster-icons.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { encodeIcns, encodeIco } from './lib/icon-files.mjs'
import { encodePng } from './lib/png.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'apps', 'broadcaster-desktop', 'src-tauri', 'icons')
const source = readFileSync(join(ROOT, 'apps', 'web', 'assets', 'app-icon.svg'), 'utf8')

/** Treść elementu `<path>` o podanym `id`. */
const layer = (id) => {
  const match = source.match(new RegExp(`<path id="${id}"[^>]*/>`))
  if (!match) throw new Error(`Brak warstwy "${id}" w app-icon.svg`)
  return match[0]
}

/** Para łuków o promieniu `r` po lewej i prawej stronie punktu (256, y). */
const wave = (y, r, angle) => {
  const dx = r * Math.cos((angle * Math.PI) / 180)
  const dy = r * Math.sin((angle * Math.PI) / 180)
  return `<path d="M${256 + dx} ${y - dy}A${r} ${r} 0 0 1 ${256 + dx} ${y + dy}M${256 - dx} ${y + dy}A${r} ${r} 0 0 1 ${256 - dx} ${y - dy}"/>`
}
const waves = (width, paths) => `<g fill="none" stroke="#E9E8E3" stroke-width="${width}">${paths}</g>`

// Znak pomniejszony o 13%, żeby po bokach zmieściły się dwie fale; droga nadal sięga dolnej krawędzi.
const large =
  layer('sky') +
  layer('hill') +
  `<g transform="translate(33.3 5.2) scale(.87)">${layer('mark')}</g>` +
  waves(34, wave(144, 156, 34) + wave(144, 214, 34))
// Do 32 px dwie fale się zlewają: zostaje jedna, grubsza, a znak ma pełny rozmiar.
const small = layer('sky') + layer('hill') + layer('mark') + waves(43, wave(160, 192, 38))

/**
 * Kwadrat z zaokrąglonymi rogami. `inset` to przezroczysty margines na bok:
 * siatka ikon macOS ma kafelek 824 px na płótnie 1024 px.
 */
const markup = (size, inset) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <clipPath id="tile"><rect width="512" height="512" rx="${inset ? 115 : 96}"/></clipPath>
  <g transform="translate(${inset} ${inset}) scale(${(512 - 2 * inset) / 512})" clip-path="url(#tile)">${size <= 32 ? small : large}</g>
</svg>`

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const png = async (size, inset = 0) => {
    const pixels = await page.evaluate(
      async ({ svg, size }) => {
        const image = new Image(size, size)
        image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0, size, size)
        return Array.from(context.getImageData(0, 0, size, size).data)
      },
      { svg: markup(size, inset), size },
    )
    return encodePng(size, size, pixels)
  }
  const images = async (sizes, inset) => {
    const list = []
    for (const size of sizes) list.push([size, await png(size, inset)])
    return list
  }
  const save = (name, bytes) => {
    writeFileSync(join(OUT_DIR, name), bytes)
    console.log(`${name.padEnd(16)} ${bytes.length} B`)
  }

  save('32x32.png', await png(32))
  save('128x128.png', await png(128))
  save('128x128@2x.png', await png(256))
  save('icon.png', await png(512))
  save('icon.ico', encodeIco(await images([16, 24, 32, 48, 64, 256])))
  save('icon.icns', encodeIcns(await images([32, 64, 128, 256, 512, 1024], 50)))
} finally {
  await browser.close()
}

/** Ikony aplikacji nadawcy (#706): rozmiary, przezroczyste rogi i fale nadawania. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../../scripts/lib/png.mjs'

const TAURI = join(dirname(fileURLToPath(import.meta.url)), '../../apps/broadcaster-desktop/src-tauri')
const read = (name) => readFileSync(join(TAURI, 'icons', name))

const readIco = (file) => {
  assert.equal(file.readUInt16LE(2), 1, 'typ pliku: ikona')
  return Array.from({ length: file.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i
    const offset = file.readUInt32LE(at + 12)
    return [file[at] || 256, decodePng(file.subarray(offset, offset + file.readUInt32LE(at + 8)))]
  })
}

const readIcns = (file) => {
  assert.equal(file.toString('ascii', 0, 4), 'icns')
  assert.equal(file.readUInt32BE(4), file.length)
  const entries = {}
  for (let at = 8; at < file.length; at += file.readUInt32BE(at + 4)) {
    entries[file.toString('ascii', at, at + 4)] = decodePng(
      file.subarray(at + 8, at + file.readUInt32BE(at + 4)),
    )
  }
  return entries
}

/** Położenie punktu rysunku (0-1) na obrazie; `inset` to margines kafelka macOS. */
const pixelAt = ({ width, rgba }, x, y, inset) => {
  const at = (value) => Math.floor((inset + value * (1 - 2 * inset)) * width)
  return rgba.subarray((at(y) * width + at(x)) * 4, (at(y) * width + at(x)) * 4 + 4)
}

/**
 * Na wysokości ramion krzyża od lewej idą: tło, fala, tło, krzyż, a dalej to samo
 * w odbiciu. Tauri przyjmuje tylko RGBA, więc rogi muszą być przezroczyste.
 */
const assertBroadcastIcon = (image, side, name, inset = 0) => {
  assert.deepEqual([image.width, image.height], [side, side], name)
  assert.ok(image.rgba[3] < 64, `${name}: róg nie jest przezroczysty`)
  assert.equal(pixelAt(image, 0.5, 0.95, inset)[3], 255, `${name}: przezroczysty środek`)
  const isLight = (x) => pixelAt(image, x, 0.29, inset)[0] > 160
  const bands = []
  for (let x = 0.02; x <= 0.98; x += 0.25 / side) if (isLight(x) !== bands.at(-1)) bands.push(isLight(x))
  const waves = side <= 32 ? 1 : 2
  assert.deepEqual(
    bands,
    Array.from({ length: 4 * waves + 3 }, (_, i) => i % 2 === 1),
    `${name}: fale i krzyż`,
  )
}

test('PNG z tauri.conf.json mają właściwe wymiary i znak nadawania', () => {
  for (const [name, side] of [
    ['32x32.png', 32],
    ['128x128.png', 128],
    ['128x128@2x.png', 256],
  ]) {
    assertBroadcastIcon(decodePng(read(name)), side, name)
  }
})

test('icon.ico ma rozmiary paska zadań i pulpitu Windows', () => {
  const images = readIco(read('icon.ico'))
  assert.deepEqual(
    images.map(([side]) => side),
    [16, 24, 32, 48, 64, 256],
  )
  for (const [side, image] of images) assertBroadcastIcon(image, side, `icon.ico ${side}`)
})

test('icon.icns ma wszystkie rozmiary macOS i margines siatki systemu', () => {
  const images = readIcns(read('icon.icns'))
  const sides = Object.fromEntries(Object.entries(images).map(([type, image]) => [type, image.width]))
  assert.deepEqual(sides, {
    ic11: 32,
    ic12: 64,
    ic07: 128,
    ic08: 256,
    ic13: 256,
    ic09: 512,
    ic14: 512,
    ic10: 1024,
  })
  for (const [type, image] of Object.entries(images)) {
    assertBroadcastIcon(image, sides[type], type, 50 / 512)
  }
})

test('w katalogu ikon nie ma plików spoza konfiguracji', () => {
  const { bundle } = JSON.parse(readFileSync(join(TAURI, 'tauri.conf.json'), 'utf8'))
  const used = bundle.icon.map((path) => path.replace('icons/', ''))
  assert.deepEqual(readdirSync(join(TAURI, 'icons')).sort(), used.sort())
})

/** Ikony aplikacji nadawcy (#706): rozmiary, przezroczyste rogi i fale nadawania. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../../scripts/lib/png.mjs'

const TAURI = join(dirname(fileURLToPath(import.meta.url)), '../../apps/broadcaster-desktop/src-tauri')
const read = (name) => readFileSync(join(TAURI, 'icons', name))

const readIco = (file) =>
  Array.from({ length: file.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i
    const offset = file.readUInt32LE(at + 12)
    return [file[at] || 256, decodePng(file.subarray(offset, offset + file.readUInt32LE(at + 8)))]
  })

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

const alphaAt = ({ width, rgba }, x, y) =>
  rgba[(Math.floor(y * width) * width + Math.floor(x * width)) * 4 + 3]
const isLight = ({ width, rgba }, x, y) =>
  rgba[(Math.floor(y * width) * width + Math.floor(x * width)) * 4] > 160

/** Tauri przyjmuje tylko RGBA, a fale mają być widoczne po obu stronach krzyża. */
const assertBroadcastIcon = (image, side, name) => {
  assert.deepEqual([image.width, image.height], [side, side], name)
  // W 16 px wygładzona krawędź zaokrąglenia zostawia w rogu ślad koloru.
  assert.ok(alphaAt(image, 0, 0) < 64, `${name}: róg nie jest przezroczysty`)
  assert.equal(alphaAt(image, 0.5, 0.5), 255, `${name}: środek jest przezroczysty`)
  const row = side <= 32 ? 0.32 : 0.29
  const light = (from, to) => {
    for (let x = from; x < to; x += 0.5 / side) if (isLight(image, x, row)) return true
    return false
  }
  assert.ok(light(0.05, 0.2) && light(0.8, 0.95), `${name}: brak fal nadawania`)
}

test('PNG z tauri.conf.json mają właściwe wymiary i znak nadawania', () => {
  for (const [name, side] of [
    ['32x32.png', 32],
    ['128x128.png', 128],
    ['128x128@2x.png', 256],
    ['icon.png', 512],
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
    assert.equal(alphaAt(image, 0.05, 0.5), 0, `${type}: brak marginesu`)
    assert.equal(alphaAt(image, 0.5, 0.5), 255, `${type}: pusta ikona`)
  }
})

test('w katalogu ikon nie ma plików spoza konfiguracji', () => {
  const { bundle } = JSON.parse(readFileSync(join(TAURI, 'tauri.conf.json'), 'utf8'))
  const used = bundle.icon.map((path) => path.replace('icons/', ''))
  assert.deepEqual(readdirSync(join(TAURI, 'icons')).sort(), [...used, 'icon.png'].sort())
})

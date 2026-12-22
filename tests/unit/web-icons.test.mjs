/** Kontrakt ikon aplikacji pielgrzyma (#704): pliki w repo i sama kontrola. */
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkIcons } from '../../scripts/check-icons.mjs'
import { decodePng, encodePng } from '../../scripts/lib/png.mjs'

const ICONS = join(dirname(fileURLToPath(import.meta.url)), '../../apps/web/public/icons')

/** Obraz RGBA, w którym kolor piksela wyznacza funkcja `(x, y)`. */
const paint = (side, color) => {
  const rgba = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) rgba.set(color(x, y), (y * side + x) * 4)
  }
  return rgba
}

/** Błędy kontroli po podmianie jednej ikony na wadliwą. */
const errorsWith = (t, name, side, color) => {
  const dir = mkdtempSync(join(tmpdir(), 'web-icons-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(ICONS, dir, { recursive: true })
  writeFileSync(join(dir, name), encodePng(side, side, paint(side, color)))
  return checkIcons(dir)
}

const DARK = [52, 71, 77, 255]
const LIGHT = [233, 232, 227, 255]

test('ikony w repo spełniają kontrakt', () => {
  assert.deepEqual(checkIcons(), [])
})

test('koder i dekoder PNG zachowują piksele z przezroczystością i bez niej', () => {
  for (const alpha of [(x) => x * 30, () => 255]) {
    const rgba = paint(8, (x, y) => [x * 31, y * 31, (x * y * 7) % 256, alpha(x)])
    assert.deepEqual(decodePng(encodePng(8, 8, rgba)), { width: 8, height: 8, rgba })
  }
})

test('koder zapisuje poprawną sumę kontrolną', () => {
  const file = encodePng(1, 1, new Uint8Array(DARK))
  assert.equal(file.subarray(-8).toString('hex'), '49454e44ae426082')
})

test('NEGATYWNY: uszkodzony i za duży plik są błędem z nazwą pliku', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'web-icons-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(ICONS, dir, { recursive: true })
  writeFileSync(join(dir, 'icon-96.png'), 'to nie obraz')
  assert.deepEqual(checkIcons(dir), ['ZŁY PLIK: icon-96.png - to nie jest plik PNG'])
  const noise = (x, y) => [(x * 7919 + y * 104729) % 251, (x * y * 31) % 253, (x * x + y * 17) % 255, 255]
  assert.match(errorsWith(t, 'icon-180.png', 180, noise).join(), /ZA DUŻY PLIK: icon-180\.png/)
})

test('NEGATYWNY: kolorowy lub pełny kwadrat nie przejdzie jako ikona paska', (t) => {
  assert.match(errorsWith(t, 'badge-96.png', 96, () => DARK).join(), /badge-96\.png - nie jest biała/)
  const full = errorsWith(t, 'badge-96.png', 96, () => [255, 255, 255, 255])
  assert.match(full.join(), /badge-96\.png - znak zajmuje 100% pola/)
})

test('NEGATYWNY: znak ikony maskowalnej poza bezpiecznym kołem jest błędem', (t) => {
  const errors = errorsWith(t, 'icon-maskable-512.png', 512, (x, y) =>
    y < 20 && Math.abs(x - 256) < 20 ? LIGHT : DARK,
  )
  assert.match(errors.join(), /POZA BEZPIECZNYM KOŁEM: icon-maskable-512\.png/)
})

test('NEGATYWNY: przezroczyste tło i zły rozmiar są błędem', (t) => {
  const clear = errorsWith(t, 'icon-192.png', 192, (x) => (x < 10 ? [0, 0, 0, 0] : DARK))
  assert.deepEqual(clear, ['PRZEZROCZYSTE TŁO: icon-192.png'])
  const small = errorsWith(t, 'icon-192.png', 96, () => DARK)
  assert.match(small.join(), /ZŁE WYMIARY: icon-192\.png - 96x96/)
})

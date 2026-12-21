// Strażnik chunków startowych (#368): ciężkie moduły trzecie nie mogą wejść do start JS.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FORBIDDEN_START_MODULES, findForbiddenStartChunks } from '../../../scripts/check-bundle-size.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

test('findForbiddenStartChunks zwraca [] dla czystego zbioru plików', () => {
  assert.deepEqual(findForbiddenStartChunks(['assets/index-abc.js', 'assets/vendor-vue-xyz.js']), [])
})

for (const leaked of ['vendor-leaflet-abc.js', 'svguitar-def.js', 'pdf-worker.js', 'html5-qrcode.js']) {
  test(`findForbiddenStartChunks wykrywa wyciek ${leaked}`, () => {
    // Wejście w obu kształtach: obiekty z manifestu oraz same nazwy plików.
    const withBytes = [
      { file: 'assets/index-abc.js', bytes: 1000 },
      { file: `assets/${leaked}`, bytes: 500 },
    ]
    assert.deepEqual(findForbiddenStartChunks(withBytes), [`assets/${leaked}`])
    assert.deepEqual(findForbiddenStartChunks([`assets/${leaked}`]), [`assets/${leaked}`])
  })
}

test('FORBIDDEN_START_MODULES obejmuje leaflet, svguitar, pdf i html5-qrcode', () => {
  assert.deepEqual(FORBIDDEN_START_MODULES, ['leaflet', 'svguitar', 'pdf', 'html5-qrcode'])
})

test('ci.yml uruchamia scripts/check-bundle-size.mjs', () => {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.match(ci, /node scripts\/check-bundle-size\.mjs/)
})

// Audyt UI #414, reguła 4: skala odstępów 4/8/12/16/24. Near-missy 5/9/18 px w padding/margin/gap
// zaokrąglamy do 4/8/16. Poza guardem: min-height, border-width, font-size i border-radius.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const ROOTS = ['packages/ui/src/styles', 'apps/web/src/assets/styles', 'apps/admin/src/assets/styles']
/** Właściwości odstępów: padding/margin/gap z wariantami kierunku, row-gap, column-gap. */
const SPACING_RE =
  /(?<![-\w])((?:row|column)-gap|(?:padding|margin|gap)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?)\s*:\s*([^;{}]*)/
const NEAR_MISS_RE = /\b(?:5|9|18)px\b/

/** Pliki .css w katalogu (rekurencyjnie). */
const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

test('spacing: brak near-miss 5/9/18 px w padding/margin/gap (reguła 4)', () => {
  const offenders = []
  for (const dir of ROOTS) {
    const abs = join(root, dir)
    if (!existsSync(abs)) continue // katalog może nie istnieć w danym drzewie
    for (const file of walk(abs)) {
      const rel = relative(root, file).split('\\').join('/')
      // Komentarze zamieniamy na spacje (zachowując linie), żeby nie łapać wartości z opisów.
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
      for (const m of css.matchAll(new RegExp(SPACING_RE.source, 'g'))) {
        if (NEAR_MISS_RE.test(m[2])) {
          const line = css.slice(0, m.index).split('\n').length
          offenders.push(`${rel}:${line} ${m[1]}: ${m[2].trim()}`)
        }
      }
    }
  }
  assert.deepEqual(offenders, [])
})

test('guard: near-miss w padding/row-gap jest łapany, border-radius i min-height nie są', () => {
  const found = (css) =>
    [...css.matchAll(new RegExp(SPACING_RE.source, 'g'))]
      .filter((m) => NEAR_MISS_RE.test(m[2]))
      .map((m) => `${m[1]}: ${m[2].trim()}`)
  assert.deepEqual(found('.x { padding: 8px 18px; }'), ['padding: 8px 18px'])
  assert.deepEqual(found('.x { row-gap: 5px; }'), ['row-gap: 5px'])
  assert.deepEqual(found('.x { border-radius: 18px; min-height: 44px; }'), [])
  assert.deepEqual(found('.x { padding: 4px 8px; }'), [])
})

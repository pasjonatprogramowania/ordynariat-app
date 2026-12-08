// Audyt UI #414, reguła 5: skala typograficzna. Literalne `font-size` (px/rem) tylko jako tokeny `--fs-*`.
// Tokeny są w rem, bo ui.ts ustawia font-size na <html> w % (skala czcionki z Ustawień).
// Znane luki, poza guardem (osobne zadania): zmienne sass $body-font-size i $button-font-size (lookbehind po
// myślniku), atrybut q-icon/q-avatar size="NNpx" (glif, nie CSS), camelCase fontSize w obiektach stylu JS
// (SongView, PilgrimSongPreview, LiveMassView), apps/web/index.html.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const ROOTS = ['apps/web/src', 'apps/admin/src', 'packages/ui/src']
const EXT = /\.(vue|css|sass|scss|ts)$/
/** Literały: `font-size: 16px`, skrót `font: 600 14px/1`, funkcje `clamp|min|max` i wartości dynamiczne `${…}`. */
const LITERAL_RE = [
  /(?<![-\w$])font(?:-size)?:\s*(?:\d+\s+)?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem)/,
  /(?<![-\w$])font-size:\s*(?:clamp|min|max)\((?!16px, var\(--fs-(?:xs|sm|md|lg)\)\))/,
  /(?<![-\w$])font-size:\s*\$\{/,
]
/** Podłoga input-style: `font-size` musi zaczynać się od `max(16px,` (także przy odstępie po dwukropku). */
const INPUT_FONT_RE = /font-size:(?!\s*max\(16px,)/
/** Wyjątki z uzasadnieniem: geometria markerów mapy i nawigacja o stałym rozmiarze (audyt #414). */
const EXEMPT = [
  {
    file: 'apps/web/src/app/components/BottomNav.vue',
    fragment: 'font-size: 13px',
    why: 'pięć zakładek w 360 px; rozmiar stały jak na master',
  },
  {
    file: 'packages/ui/src/components/chat/ChatE2eeDialog.vue',
    fragment: 'clamp(14px, 4.4vw, 20px)',
    why: 'kod odzyskiwania skaluje się z szerokością ekranu',
  },
  {
    file: 'apps/web/src/views/MapView.vue',
    fragment: 'font-size:${size - 4}px',
    why: 'ikona markera Leaflet, geometria mapy',
  },
  {
    file: 'apps/web/src/views/MapView.vue',
    fragment: 'font:600 14px/1 Poppins',
    why: 'kółko klastra Leaflet o stałych 34 px',
  },
  {
    file: 'apps/admin/src/views/MapPointsView.vue',
    fragment: 'font:600 14px/1 Poppins',
    why: 'kółko klastra Leaflet o stałych 34 px',
  },
  {
    file: 'apps/admin/src/utils/mapPoints.ts',
    fragment: 'font-size:28px',
    why: 'ikona markera, geometria mapy',
  },
  {
    file: 'apps/admin/src/utils/mapPoints.ts',
    fragment: 'font-size:26px',
    why: 'tekst markera, geometria mapy',
  },
  {
    file: 'packages/ui/src/styles/quasar-surfaces.css',
    fragment: 'font-size: 1.25rem; /* emoji reakcji',
    why: 'emoji to glif w przycisku 44 px; mapowanie na 24 px powiększało go o 4 px',
  },
  {
    file: 'packages/ui/src/styles/quasar-surfaces.css',
    fragment: 'font-size: 0.62rem; /* licznik',
    why: 'licznik 16 px o stałej wysokości; mapowanie na 12 px zmieniało geometrię',
  },
  {
    file: 'packages/ui/src/styles/quasar-surfaces.css',
    fragment: 'font-size: 20px; /* ikona composera',
    why: 'ikona w composerze jest glifem; mapowanie na 24 px powiększało ją o 4 px',
  },
]

/** Pliki stylów i szablonów w katalogu, bez testów i zależności. */
const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist' && name !== '__tests__') walk(p, out)
    } else if (EXT.test(name) && !/\.(spec|test)\./.test(name)) out.push(p)
  }
  return out
}

test('font-size: literały (px/rem/clamp/${}) w .vue/.css/.sass/.scss/.ts tylko jako tokeny --fs-* albo EXEMPT (reguła 5)', () => {
  const offenders = []
  const hits = new Map(EXEMPT.map((e) => [e, 0]))
  for (const dir of ROOTS) {
    for (const file of walk(join(root, dir))) {
      const rel = relative(root, file).split('\\').join('/')
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((text, i) => {
          const exempt = EXEMPT.find((e) => e.file === rel && text.includes(e.fragment))
          if (exempt) {
            hits.set(exempt, hits.get(exempt) + 1)
            return
          }
          if (LITERAL_RE.some((re) => re.test(text))) offenders.push(`${rel}:${i + 1} ${text.trim()}`)
        })
    }
  }
  assert.deepEqual(offenders, [])
  // Każdy wyjątek ma dokładnie jedną linię: drugi taki sam literał nie przechodzi po cichu.
  const badExempt = EXEMPT.filter((e) => hits.get(e) !== 1).map(
    (e) => `${e.file} "${e.fragment}" ×${hits.get(e)}`,
  )
  assert.deepEqual(badExempt, [])
})

test('skala: cztery tokeny --fs-* w :root, w rem', () => {
  const css = readFileSync(join(root, 'packages/ui/src/styles/quasar-surfaces.css'), 'utf8')
  const rootBlock = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')))
  assert.match(rootBlock, /--fs-xs:\s*0\.75rem;/)
  assert.match(rootBlock, /--fs-sm:\s*0\.875rem;/)
  assert.match(rootBlock, /--fs-md:\s*1rem;/)
  assert.match(rootBlock, /--fs-lg:\s*1\.5rem;/)
})

test('wydruk QR: okno print dostaje tokeny --fs-* (nowe okno nie dziedziczy CSS aplikacji)', () => {
  const src = readFileSync(join(root, 'packages/ui/src/components/chat/ChatAttendanceQrDialog.vue'), 'utf8')
  assert.match(src, /<style>:root\{\$\{tokens\}\}<\/style>/)
})

test('glify i licznik zostają w px: ikona composera, emoji reakcji i licznik to nie tekst (stała geometria)', () => {
  const css = readFileSync(join(root, 'packages/ui/src/styles/quasar-surfaces.css'), 'utf8')
  assert.match(css, /\.chat-composer \.q-icon \{\s*font-size: 20px;/)
  assert.match(css, /\.chat-reaction-picker-btn \{[^}]*font-size: 1\.25rem;/)
  assert.match(css, /\.chat-mentions-badge \{[^}]*font-size: 0\.62rem;/)
})

test('input-style: font-size pól formularza podłogowany do 16 px (AGENTS §14.2, iOS nie zoomuje)', () => {
  const offenders = []
  for (const dir of ROOTS) {
    for (const file of walk(join(root, dir))) {
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/input-style="([^"]*)"/g)) {
        if (INPUT_FONT_RE.test(m[1])) {
          const line = src.slice(0, m.index).split('\n').length
          offenders.push(`${relative(root, file).split('\\').join('/')}:${line} ${m[1]}`)
        }
      }
    }
  }
  assert.deepEqual(offenders, [])
})

test('guard: wiodąca kropka (.875rem) jest literałem, a poprawna podłoga ze spacją nie jest flagowana', () => {
  assert.ok(
    LITERAL_RE.some((re) => re.test('font-size: .875rem;')),
    'font-size: .875rem musi być wykryty',
  )
  assert.ok(
    !INPUT_FONT_RE.test('font-size: max(16px, var(--fs-md))'),
    'poprawna podłoga ze spacją nie może być flagowana',
  )
  assert.ok(INPUT_FONT_RE.test('font-size: 12px'), 'literał bez podłogi musi być flagowany')
})

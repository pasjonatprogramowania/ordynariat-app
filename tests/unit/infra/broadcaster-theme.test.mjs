// Motyw jasny/ciemny aplikacji nadawcy: wybór zapamiętany wygrywa z ustawieniem systemu,
// przełącznik zapisuje wybór, a każdy token jasnego motywu ma odpowiednik w ciemnym.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const UI = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'apps',
  'broadcaster-desktop',
  'ui',
)
const THEME_JS = readFileSync(join(UI, 'theme.js'), 'utf8')
const KEY = 'ordynariat.broadcaster.theme'

function runTheme({ saved = null, systemDark = false, storageThrows = false } = {}) {
  const store = new Map(saved === null ? [] : [[KEY, saved]])
  const localStorage = {
    getItem: (key) => {
      if (storageThrows) throw new Error('brak dostępu')
      return store.get(key) ?? null
    },
    setItem: (key, value) => {
      if (storageThrows) throw new Error('brak dostępu')
      store.set(key, value)
    },
  }
  const context = {
    localStorage,
    document: { documentElement: { dataset: {} } },
    matchMedia: (query) => ({ matches: query === '(prefers-color-scheme: dark)' && systemDark }),
  }
  context.window = context
  vm.runInNewContext(THEME_JS, context)
  return { context, store, theme: () => context.document.documentElement.dataset.theme }
}

test('zapamiętany wybór wygrywa z ustawieniem systemu', () => {
  assert.equal(runTheme({ saved: 'dark', systemDark: false }).theme(), 'dark')
  assert.equal(runTheme({ saved: 'light', systemDark: true }).theme(), 'light')
})

test('bez wyboru albo z błędną wartością obowiązuje ustawienie systemu', () => {
  assert.equal(runTheme({ systemDark: true }).theme(), 'dark')
  assert.equal(runTheme({ systemDark: false }).theme(), 'light')
  assert.equal(runTheme({ saved: 'niebieski', systemDark: true }).theme(), 'dark')
})

test('błąd localStorage nie blokuje motywu ani przełącznika', () => {
  const run = runTheme({ storageThrows: true, systemDark: true })
  assert.equal(run.theme(), 'dark')
  assert.equal(run.context.toggleBroadcasterTheme(), 'light')
  assert.equal(run.theme(), 'light')
})

test('przełącznik zmienia motyw i zapamiętuje wybór', () => {
  const run = runTheme({ systemDark: false })
  assert.equal(run.context.toggleBroadcasterTheme(), 'dark')
  assert.equal(run.theme(), 'dark')
  assert.equal(run.store.get(KEY), 'dark')
  assert.equal(run.context.toggleBroadcasterTheme(), 'light')
  assert.equal(run.store.get(KEY), 'light')
})

test('każdy token :root ma wartość w motywie ciemnym', () => {
  const css = readFileSync(join(UI, 'style.css'), 'utf8')
  const tokens = (selector) => {
    const start = css.indexOf(`${selector} {`)
    assert.notEqual(start, -1, selector)
    const body = css.slice(start, css.indexOf('}', start))
    return new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]))
  }
  const light = tokens(':root')
  const dark = tokens(":root[data-theme='dark']")
  assert.ok(light.size > 0)
  assert.deepEqual(
    [...light].filter((token) => !dark.has(token)),
    [],
  )
})

test('okno powiększonego kodu QR (biała karta) zostaje jasne w motywie ciemnym', () => {
  const css = readFileSync(join(UI, 'style.css'), 'utf8')
  const values = (selector) => {
    const start = css.indexOf(`${selector} {`)
    assert.notEqual(start, -1, selector)
    const body = css.slice(start, css.indexOf('}', start))
    return new Map(
      [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
    )
  }
  const light = values(':root')
  const dialog = values('.pairing-dialog')
  // Tekst, podpowiedź i przycisk „Zamknij” na białym tle muszą użyć jasnej palety.
  for (const token of ['--text', '--muted', '--primary', '--on-primary', '--accent']) {
    assert.equal(dialog.get(token), light.get(token), token)
  }
})

test('theme.js ładuje się w <head> przed treścią, przełącznik ma stałą etykietę', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8')
  const head = html.slice(0, html.indexOf('</head>'))
  assert.match(head, /<script src="theme\.js"><\/script>/)
  assert.match(html, /<button id="toggle-theme"[^>]*aria-pressed="false"[^>]*>Ciemny motyw<\/button>/)
  const main = readFileSync(join(UI, 'main.js'), 'utf8')
  assert.doesNotMatch(main, /textContent\s*=.*Motyw/)
  assert.doesNotMatch(main, new RegExp(KEY.replaceAll('.', '\\.')), 'klucz motywu tylko w theme.js')
})

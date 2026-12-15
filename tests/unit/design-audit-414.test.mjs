// Audyt UI #414, reguły 1 (dotyk min. 44 px) i 2 (nagłówek min. 1,5× body) w konkretnych miejscach z audytu.
// Test czyta źródła (bez renderowania), bo style są scoped i nie da się ich sprawdzić w jsdom.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const read = (rel) => readFileSync(resolve(root, rel), 'utf8')

/**
 * Bloki reguł, w których któryś selektor (z listy po przecinkach) to `selector`
 * albo kończy się nim jako potomek (np. `body.body--dark .klasa`). Komentarze są pomijane.
 */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const bodies = (src, selector) => {
  const css = src.replace(/\/\*[\s\S]*?\*\//g, '')
  // Tekst przed `{` może zawierać znacznik `<style scoped>` i nową linię, stąd dopasowanie na końcu tokenu.
  const tail = new RegExp(`(?:^|[\\s>])${escapeRe(selector)}$`)
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) =>
      m[1].split(',').some((s) => {
        const t = s.trim()
        return t === selector || tail.test(t)
      }),
    )
    .map((m) => m[2])
}

/** Wszystkie wartości właściwości ze wszystkich pasujących bloków, w kolejności źródła. */
const values = (blocks, prop) => {
  const re = new RegExp(`(?:^|[;{\\s])${prop}\\s*:\\s*([^;}]+)`, 'g')
  return blocks.flatMap((b) => [...b.matchAll(re)].map((m) => m[1].trim()))
}

/** Tokeny `--fs-*` z :root (np. 1rem), żeby `var(--fs-md)` dało się przeliczyć na piksele. */
const FS_TOKENS = Object.fromEntries(
  [...read('packages/ui/src/styles/quasar-surfaces.css').matchAll(/(--fs-\w+):\s*([\d.]+(?:px|rem))/g)].map(
    (m) => [m[1], m[2]],
  ),
)

/** Piksele (1rem = 16 px). Inne jednostki odrzucamy, żeby zmiana nie przeszła po cichu. */
const toPx = (value) => {
  const resolved = value?.replace(/var\((--[\w-]+)\)/, (_, name) => FS_TOKENS[name] ?? name)
  const m = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(resolved ?? '')
  assert.ok(m, `nieobsługiwana wartość: ${value}`)
  return m[2] === 'rem' ? Number(m[1]) * 16 : Number(m[1])
}

/** Piksele każdej deklaracji właściwości, we wszystkich pasujących blokach. */
const pxAll = (blocks, prop) => values(blocks, prop).map(toPx)

const MAP_VIEW = 'apps/web/src/views/MapView.vue'
const POLL = 'packages/ui/src/components/chat/ChatPollCard.vue'
const INFO = 'packages/ui/src/components/chat/ChatRoomInfoDialog.vue'
const SURFACES = 'packages/ui/src/styles/quasar-surfaces.css'
const PIN = 'packages/ui/src/components/chat/ChatPinBanner.vue'
const CHAT = 'apps/web/src/features/assistant/AssistantChat.vue'
const DOCS = 'apps/web/src/features/assistant/AssistantDocuments.vue'
const TOOL = 'apps/web/src/features/assistant/AssistantToolCall.vue'

test('dotyk: wybór koloru grupy ma co najmniej 44×44 px', () => {
  const group = bodies(read('apps/admin/src/components/groups/GroupColorPicker.vue'), '.group-color')
  assert.deepEqual(pxAll(group, 'width'), [44])
  assert.deepEqual(pxAll(group, 'height'), [44])
})

test('dotyk: przycisk głosowania w ankiecie ma min. 44 px wysokości', () => {
  const btn = bodies(read(POLL), '.chat-poll-votes-btn')
  assert.deepEqual(pxAll(btn, 'min-height'), [44])
})

test('dotyk: przycisk odpinania nie jest „dense” i ma 44×44 px', () => {
  const src = read(INFO)
  const at = src.indexOf('icon="mdi-pin-off"')
  assert.ok(at >= 0, 'brak przycisku odpinania')
  const start = Math.max(src.lastIndexOf('<QBtn', at), src.lastIndexOf('<q-btn', at))
  assert.ok(start >= 0, 'brak otwarcia <QBtn> przed przyciskiem odpinania')
  const end = src.indexOf('/>', at)
  assert.ok(end > at, 'brak domknięcia znacznika przycisku odpinania')
  const btn = src.slice(start, end + 2)
  assert.doesNotMatch(btn, /\bdense\b/)
  assert.match(btn, /min-width: 44px/)
  assert.match(btn, /min-height: 44px/)
})

test('dotyk: wiersze menu czatu mają min. 44 px wysokości (także w nadpisaniach)', () => {
  const css = read(SURFACES)
  for (const selector of ['.chat-att-menu-item', '.chat-filter-menu-item']) {
    assert.deepEqual(pxAll(bodies(css, selector), 'min-height'), [44], selector)
  }
})

test('dotyk: klastrowy marker na mapie admina ma obszar trafienia 44 px', () => {
  const src = read('apps/admin/src/views/MapPointsView.vue')
  const cluster = src.slice(src.indexOf('const clusterIcon'), src.indexOf('const addMarker'))
  assert.match(cluster, /iconSize: \[44, 44\]/)
  assert.match(cluster, /iconAnchor: \[22, 22\]/)
  assert.match(cluster, /width:44px;height:44px/)
})

test('nagłówek: tytuł mapy ma co najmniej 24 px (1,5× body)', () => {
  const sizes = pxAll(bodies(read(MAP_VIEW), '.map-list h2'), 'font-size')
  assert.ok(sizes.length > 0 && sizes.every((px) => px >= 24), `rozmiary: ${sizes}`)
})

test('nagłówek: pusty stan asystenta ma co najmniej 24 px', () => {
  const sizes = pxAll(bodies(read(CHAT), '.assistant-chat__empty-title'), 'font-size')
  assert.ok(sizes.length > 0 && sizes.every((px) => px >= 24), `rozmiary: ${sizes}`)
})

test('nagłówek: tytuł okna dokumentów ma co najmniej 24 px', () => {
  const sizes = pxAll(bodies(read(DOCS), '.assistant-docs__dialog-title'), 'font-size')
  assert.ok(sizes.length > 0 && sizes.every((px) => px >= 24), `rozmiary: ${sizes}`)
})

test('nagłówek: nagłówek czatu jest zdefiniowany raz, 16 px', () => {
  const blocks = bodies(read(SURFACES), '.chat-room-header-title')
  assert.deepEqual(pxAll(blocks, 'font-size'), [16])
})

test('etykieta narzędzia w czacie nie jest mniejsza niż body (16 px, waga 600)', () => {
  const blocks = bodies(read(TOOL), '.assistant-tool__title')
  assert.deepEqual(pxAll(blocks, 'font-size'), [16])
  assert.deepEqual(values(blocks, 'font-weight'), ['600'])
})

test('linia statusu narzędzia w czacie zostaje 12 px (nie należy do etykiety)', () => {
  const blocks = bodies(read(TOOL), '.assistant-tool__status')
  assert.deepEqual(pxAll(blocks, 'font-size'), [12])
})

test('tytuł przypiętej wiadomości ma wagę 600 (wyjątek od 1,5×: jednowierszowy baner)', () => {
  assert.deepEqual(values(bodies(read(PIN), '.chat-pin-title'), 'font-weight'), ['600'])
})

test('ciemny motyw: hover używa tego samego tokenu co pole (bez dwóch zbliżonych szarości)', () => {
  const dark = bodies(read(SURFACES), 'body.body--dark')[0]
  assert.ok(dark, 'brak bloku body.body--dark')
  const prop = (name) => dark.match(new RegExp(`${name}:\\s*([^;]+)`))?.[1]?.trim()
  const hover = prop('--q-hover')
  const input = prop('--q-input')
  assert.ok(hover && input, 'brak tokenów --q-hover / --q-input')
  assert.ok(hover === 'var(--q-input)' || hover === input, `hover=${hover}, input=${input}`)
})

test('etykieta karty tabeli używa tokenu tekstu drugorzędnego, bez heksu w fallbacku', () => {
  const blocks = bodies(read('apps/admin/src/components/ResponsiveTableCard.vue'), '.rtc-label')
  assert.ok(blocks.length > 0, 'brak selektora .rtc-label')
  for (const value of values(blocks, 'color')) {
    assert.equal(value, 'var(--q-text-secondary)')
    assert.doesNotMatch(value, /#[0-9a-fA-F]{3,8}/)
  }
})

test('tło dokumentu w JS nie powtarza heksów palety (jedno źródło w packages/ui)', () => {
  for (const rel of [
    'apps/web/src/stores/ui.ts',
    'apps/web/src/app/plugins/earlyTheme.ts',
    'apps/admin/src/utils/uiPrefs.ts',
  ]) {
    assert.doesNotMatch(read(rel), /#[0-9a-fA-F]{6}/, `heks w ${rel}`)
  }
})

test('aplikacja pielgrzyma nie duplikuje palety marki z packages/ui', () => {
  assert.equal(existsSync(resolve(root, 'apps/web/src/quasar-brand.ts')), false)
  assert.match(read('apps/web/src/bootstrap.ts'), /@ordynariat\/ui\/quasar-brand/)
})

test('dolny pasek: zakładki mają tę samą wysokość co pasek (48 px)', () => {
  const src = read('apps/web/src/app/components/BottomNav.vue')
  assert.match(src, /class="bottom-nav"[\s\S]*?min-height:\s*48px/)
  assert.match(src, /<q-route-tab[\s\S]*?min-height:\s*48px/)
})

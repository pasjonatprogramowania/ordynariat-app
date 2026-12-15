// #371: picker reakcji jest pozycjonowany absolutnie w bąbelku. Bez `width: max-content` jego szerokość
// wynika z szerokości bąbelka, więc przy krótkiej wiadomości przyciski układały się w kolumnę (ok. 320 px
// wysokości w Chromium) i picker wychodził nad listę, przycięty pod paskiem E2EE i przypiętym ogłoszeniem.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(
  resolve(import.meta.dirname, '..', '..', 'packages/ui/src/styles/quasar-surfaces.css'),
  'utf8',
)

test('picker reakcji ma szerokość z treści, nie z szerokości bąbelka', () => {
  const block = css.match(/\n\.chat-reaction-picker \{([^}]*)\}/)
  assert.ok(block, 'brak reguły .chat-reaction-picker')
  assert.match(block[1], /\bwidth:\s*max-content;/)
})

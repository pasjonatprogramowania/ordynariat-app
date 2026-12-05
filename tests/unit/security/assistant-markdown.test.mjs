// ADR-0065 pkt 4: StreamMarkdown wstawia HTML przez innerHTML, więc wyjście modelu
// nie może stać się żywym znacznikiem. Sprawdzamy wynik renderu, nie wejście.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown } from '../../../node_modules/vue-llm/dist/components.js'

test('markdown asystenta: tag img z onerror jest escapowany', () => {
  assert.doesNotMatch(renderMarkdown('<img src=x onerror=alert(1)>'), /<img/)
})

test('markdown asystenta: tag script nie przechodzi do HTML', () => {
  assert.doesNotMatch(renderMarkdown('<script>alert(1)</script>'), /<script/)
})

test('markdown asystenta: link javascript: nie trafia do HTML', () => {
  assert.doesNotMatch(renderMarkdown('[klik](javascript:alert(1))'), /javascript:/)
})

test('markdown asystenta: obrazek javascript: nie trafia do HTML', () => {
  assert.doesNotMatch(renderMarkdown('![x](javascript:alert(1))'), /javascript:/)
})

test('markdown asystenta: surowy anchor z javascript: nie trafia do HTML', () => {
  const out = renderMarkdown('<a href="javascript:alert(1)">x</a>')

  assert.doesNotMatch(out, /<a /)
  assert.doesNotMatch(out, /href="javascript:/)
})

test('markdown asystenta: markdown nadal działa, a surowy <b> jest escapowany', () => {
  const out = renderMarkdown('**ok** <b>tekst</b>')

  assert.match(out, /<strong>ok<\/strong>/)
  assert.doesNotMatch(out, /<b>/)
})

test('markdown asystenta: HTML w bloku kodu jest escapowany, nie wykonywany', () => {
  const out = renderMarkdown('```\n<img src=x onerror=alert(2)>\n```')

  assert.match(out, /&lt;img/)
  assert.doesNotMatch(out, /<img/)
})

test('markdown asystenta: żadna próba nie daje żywego script/img/onerror', () => {
  const probes = [
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '[klik](javascript:alert(1))',
    '![x](javascript:alert(1))',
    '<a href="javascript:alert(1)">x</a>',
    '**ok** <b>tekst</b>',
    '```\n<img src=x onerror=alert(2)>\n```',
  ]

  for (const probe of probes) {
    const out = renderMarkdown(probe)

    assert.doesNotMatch(out, /<script/, `żywioł <script> dla: ${probe}`)
    assert.doesNotMatch(out, /<img/, `żywioł <img> dla: ${probe}`)
    // onerror= jest bezpieczne tylko jako tekst encji; żywe to atrybut w prawdziwym tagu.
    assert.doesNotMatch(out, /<[^>]*onerror=/, `żywioł onerror= dla: ${probe}`)
  }
})

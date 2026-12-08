// ADR-0066 pkt 4: StreamMarkdown wstawia HTML przez innerHTML, więc wyjście modelu
// nie może stać się żywym znacznikiem. Sprawdzamy wynik renderu, nie wejście,
// ORAZ wynik wstawienia do DOM (happy-dom) - sam string nie dowodzi, że parser
// przeglądarki nie zinterpretuje go jako kodu.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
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

test('markdown asystenta: wstawiony do DOM nie tworzy żywych elementów XSS', () => {
  const { document } = new Window()
  const host = document.createElement('div')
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
    host.innerHTML = renderMarkdown(probe)

    assert.equal(host.querySelector('script'), null, `żywioł <script> w DOM dla: ${probe}`)
    assert.equal(host.querySelector('[onerror]'), null, `żywioł onerror= w DOM dla: ${probe}`)
    assert.equal(host.querySelector('a[href^="javascript:"]'), null, `żywioł javascript: w DOM dla: ${probe}`)
  }

  host.innerHTML = renderMarkdown('**ok**')
  assert.equal(host.querySelector('strong')?.textContent, 'ok', 'Markdown nadal renderuje się w DOM')
})

// Część 4 ADR-0064: parser DuckDuckGo, cache i limit zapytań proxy `web_search`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const lib = require('../hooks/lib/assistantSearch.js')
const fixture = readFileSync(new URL('./fixtures/assistant-search.html', import.meta.url), 'utf8')

test('web_search: parser zwraca tylko bezpieczne adresy http(s)', () => {
  const results = lib.parseResults(fixture)

  assert.equal(results.length, 2)
  assert.deepEqual(results[0], {
    title: 'Ordynariat Polowy & Wojsko',
    url: 'https://ordynariat.wp.mil.pl/',
    snippet: 'Strona Ordynariatu Polowego WP.',
  })
  assert.equal(results[1].url, 'https://example.org/plan')
})

test('web_search: javascript:, ftp i redirect bez celu są odrzucane', () => {
  for (const href of ['javascript:alert(1)', 'ftp://example.org/x', '//duckduckgo.com/l/?rut=abc']) {
    assert.equal(lib.resultUrl(href), '', href)
  }
})

test('web_search: parser nie zwraca więcej niż 5 wyników i czyta uszkodzony HTML jako pusty', () => {
  const block = (i) =>
    `<div class="result results_links"><a class="result__a" href="https://example.org/${i}">Wynik ${i}</a></div>`
  const html = '<div class="result results_links">' + Array.from({ length: 8 }, (_, i) => block(i)).join('')
  assert.equal(lib.parseResults(html).length, 5)
  assert.deepEqual(lib.parseResults('<html>brak wyników</html>'), [])
})

test('web_search: zapytanie jest przycinane do 200 znaków, puste odrzucane', () => {
  assert.equal(lib.normalizeQuery('  msza   w  polu '), 'msza w polu')
  assert.equal(lib.normalizeQuery(' \n\t '), '')
  assert.equal(lib.normalizeQuery('x'.repeat(500)).length, lib.MAX_QUERY_LENGTH)
})

test('web_search: cache wygasa po 10 minutach i nie rośnie bez końca', () => {
  let now = 0
  const cache = lib.createCache(() => now)
  cache.set('msza', [{ title: 'A', url: 'https://example.org', snippet: '' }])
  assert.equal(cache.get('msza').length, 1)
  now = lib.CACHE_TTL_MS + 1
  assert.equal(cache.get('msza'), null)

  now = 0
  const bounded = lib.createCache(() => now)
  for (let i = 0; i < 250; i += 1) bounded.set(`q${i}`, [])
  assert.ok(bounded.size() <= 200)
})

test('web_search: limit to 20 zapytań na godzinę, potem okno się otwiera', () => {
  let now = 0
  const limiter = lib.createRateLimiter(() => now)
  for (let i = 0; i < 20; i += 1) assert.equal(limiter.take('user-1'), true, `zapytanie ${i + 1}`)
  assert.equal(limiter.take('user-1'), false)
  assert.equal(limiter.take('user-2'), true)
  now = lib.RATE_WINDOW_MS + 1
  assert.equal(limiter.take('user-1'), true)
})

test('web_search: odpowiedź UTF-8 z proxy nie gubi polskich znaków', () => {
  const bytes = Array.from(Buffer.from('Msza święta — 9:00', 'utf8'))
  assert.equal(lib.bytesToUtf8(bytes), 'Msza święta — 9:00')
  assert.equal(lib.bytesToUtf8('już tekst'), 'już tekst')
})

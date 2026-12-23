// A-08: meta CSP dla web i APK. Vite wstrzykuje politykę tylko w buildzie;
// w dev CSP blokowałoby HMR (inline/eval), dlatego testujemy gotowy HTML.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CSP_MARKER, apiOrigin, assertCspMeta, buildCsp, renderCspMeta } from '../../../scripts/csp.mjs'

test('CSP: connect-src, img-src i media-src dopuszczają tylko API i blob, script-src wyłącznie self (ADR-0125)', () => {
  const csp = buildCsp('https://api.example.org:8443/base')

  assert.match(csp, /connect-src 'self' https:\/\/api\.example\.org:8443(;|$)/)
  assert.match(csp, /img-src [^;]*blob: [^;]*https:\/\/api\.example\.org:8443/)
  assert.match(csp, /media-src 'self' blob: https:\/\/api\.example\.org:8443/)
  // ADR-0062: odszyfrowany PDF z czatu w podglądzie <iframe> jako objectURL.
  assert.match(csp, /frame-src 'self' blob:/)
  assert.match(csp, /worker-src 'self' blob:/)
  assert.match(csp, /https:\/\/\*\.tile\.openstreetmap\.org/)
  assert.doesNotMatch(csp, /unsafe-eval/)

  const scriptSrc = csp.split('; ').find((part) => part.startsWith('script-src'))
  assert.equal(scriptSrc, "script-src 'self'")
})

test('CSP: domyślnie dopuszcza lokalne API dev-servera', () => {
  assert.match(buildCsp(''), /connect-src 'self' http:\/\/localhost:8090/)
  assert.equal(apiOrigin('http://localhost:8090/api'), 'http://localhost:8090')
})

test('CSP w Caddy: bez adresów modeli i WebAssembly, z których aplikacje już nie korzystają (ADR-0125)', () => {
  const caddyfile = readFileSync(new URL('../../../infra/caddy/Caddyfile', import.meta.url), 'utf8')
  const policies = caddyfile.split('\n').filter((line) => line.includes('Content-Security-Policy "'))

  assert.equal(policies.length, 2)
  for (const policy of policies) {
    assert.match(policy, /script-src 'self';/)
    assert.match(policy, /connect-src 'self';/)
  }
})

test('CSP: render zamienia znacznik na meta tagę', () => {
  const html = `<html><head>${CSP_MARKER}</head></html>`

  const out = renderCspMeta(html, 'https://api.example.org')

  assert.doesNotMatch(out, /__ORDYNARIAT_CSP__/)
  assert.match(out, /<meta http-equiv="Content-Security-Policy" content="[^"]+"/)
  assert.doesNotThrow(() => assertCspMeta(out, 'https://api.example.org'))
})

test('CSP: walidacja odrzuca brak meta, unsafe-eval i obcy connect-src', () => {
  assert.throws(() => assertCspMeta('<html></html>', 'https://api.example.org'), /Brak meta CSP/)
  assert.throws(
    () =>
      assertCspMeta(
        '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'self\' https://api.example.org; unsafe-eval">',
        'https://api.example.org',
      ),
    /unsafe-eval/,
  )
  assert.throws(
    () =>
      assertCspMeta(
        '<meta http-equiv="Content-Security-Policy" content="connect-src \'self\' https://other.example.org">',
        'https://api.example.org',
      ),
    /origin API/,
  )
})

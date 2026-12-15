// A-08: meta CSP dla web i APK. Vite wstrzykuje politykę tylko w buildzie;
// w dev CSP blokowałoby HMR (inline/eval), dlatego testujemy gotowy HTML.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CSP_MARKER, apiOrigin, assertCspMeta, buildCsp, renderCspMeta } from '../../../scripts/csp.mjs'

test('CSP: connect-src, img-src i media-src dopuszczają API/blob/HF, script-src tylko wasm-unsafe-eval bez unsafe-eval', () => {
  const csp = buildCsp('https://api.example.org:8443/base')

  assert.match(
    csp,
    // ADR-0064: asystent łączy się z OpenRouterem wprost z przeglądarki (klucz użytkownika).
    /connect-src 'self' https:\/\/api\.example\.org:8443 https:\/\/huggingface\.co https:\/\/\*\.hf\.co https:\/\/openrouter\.ai(;|$)/,
  )
  assert.match(csp, /img-src [^;]*blob: [^;]*https:\/\/api\.example\.org:8443/)
  assert.match(csp, /media-src 'self' blob: https:\/\/api\.example\.org:8443/)
  // ADR-0062: odszyfrowany PDF z czatu w podglądzie <iframe> jako objectURL.
  assert.match(csp, /frame-src 'self' blob:/)
  assert.match(csp, /worker-src 'self' blob:/)
  assert.match(csp, /https:\/\/\*\.tile\.openstreetmap\.org/)
  assert.doesNotMatch(csp, /(?<!wasm-)unsafe-eval/)

  const scriptSrc = csp.split('; ').find((part) => part.startsWith('script-src'))
  assert.equal(scriptSrc, "script-src 'self' 'wasm-unsafe-eval'")
})

test('CSP: domyślnie dopuszcza lokalne API dev-servera', () => {
  assert.match(buildCsp(''), /connect-src 'self' http:\/\/localhost:8090/)
  assert.equal(apiOrigin('http://localhost:8090/api'), 'http://localhost:8090')
})

test('CSP: VITE_MODEL_MIRROR_URL dopuszcza origin lustra modeli w connect-src (ADR-0099)', () => {
  const csp = buildCsp('https://api.example.org', 'https://models.example.org/models')
  assert.match(csp, /connect-src [^;]*https:\/\/models\.example\.org(;|$)/)

  const bezLustra = buildCsp('https://api.example.org', '')
  assert.doesNotMatch(bezLustra, /models\.example\.org/)
  assert.throws(
    () => buildCsp('https://api.example.org', 'ftp://models.example.org'),
    /VITE_MODEL_MIRROR_URL/,
  )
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

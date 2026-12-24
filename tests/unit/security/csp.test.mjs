// A-08: meta CSP dla web i APK. Vite wstrzykuje politykę tylko w buildzie;
// w dev CSP blokowałoby HMR (inline/eval), dlatego testujemy gotowy HTML.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CSP_MARKER, apiOrigin, assertCspMeta, buildCsp, renderCspMeta } from '../../../scripts/csp.mjs'

test('CSP: connect-src, img-src i media-src dopuszczają API i blob, script-src wyłącznie self (ADR-0125)', () => {
  const csp = buildCsp('https://api.example.org:8443/base')

  assert.match(csp, /connect-src 'self' https:\/\/api\.example\.org:8443(;|$)/)
  assert.match(csp, /img-src [^;]*blob: [^;]*https:\/\/api\.example\.org:8443/)
  assert.match(csp, /media-src 'self' blob: https:\/\/api\.example\.org:8443/)
  // ADR-0062: odszyfrowany PDF z czatu w podglądzie <iframe> jako objectURL.
  assert.match(csp, /frame-src 'self' blob:/)
  assert.match(csp, /worker-src 'self'(;|$)/)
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

// #837: tunel Cloudflare dostaje wyjątek tylko w media-src (audio i wideo), nigdzie indziej.
const policyOf = (line) => line?.match(/Content-Security-Policy "([^"]*)"/)?.[1] ?? ''

/** Dzieli politykę na dyrektywy: nazwa -> lista źródeł. */
const parseDirectives = (policy) =>
  new Map(
    policy
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, ...sources] = part.split(/\s+/)
        return [name, sources]
      }),
  )

const assertTunnelOnlyInMedia = (name, directives, expected) => {
  const media = directives.get('media-src') ?? []
  assert.deepEqual(media, expected, `${name}: media-src`)
  for (const forbidden of ['*', 'https:', 'http:', 'http://*.trycloudflare.com']) {
    assert.ok(!media.includes(forbidden), `${name}: media-src nie może zawierać ${forbidden}`)
  }
  for (const [directive, sources] of directives) {
    if (directive === 'media-src') continue
    assert.ok(
      !sources.some((source) => source.includes('trycloudflare')),
      `${name}: ${directive} nie może wskazywać tunelu`,
    )
  }
}

test('CSP: media-src dopuszcza tunel Cloudflare tylko dla audio i wideo (#837)', () => {
  const caddyfile = readFileSync(new URL('../../../infra/caddy/Caddyfile', import.meta.url), 'utf8')
  const policies = caddyfile.split('\n').filter((line) => line.includes('Content-Security-Policy "'))
  const notDocuments = policies.find((line) => line.includes("frame-ancestors 'none'"))
  const documents = policies.find((line) => line.includes("frame-ancestors 'self'"))
  assert.ok(notDocuments && documents, 'brak polityk @notDocuments lub @documents w Caddyfile')

  assertTunnelOnlyInMedia('buildCsp', parseDirectives(buildCsp('https://api.example.org')), [
    "'self'",
    'blob:',
    'https://api.example.org',
    'https://*.trycloudflare.com',
  ])
  assertTunnelOnlyInMedia('Caddy @notDocuments', parseDirectives(policyOf(notDocuments)), [
    "'self'",
    'blob:',
    'https://*.trycloudflare.com',
  ])
  // @documents (PDF i załączniki czatu) nigdy nie odtwarzają transmisji.
  assert.doesNotMatch(policyOf(documents), /trycloudflare/)
})

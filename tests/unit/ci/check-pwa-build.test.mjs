// Bramka PWA (#398): scripts/check-pwa-build.mjs sprawdza precache po buildzie.
// Test podaje katalog dist jako argument, więc działa na fixturach w katalogu tymczasowym.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'check-pwa-build.mjs')

// Katalog dist z sw.js (precache z podanymi adresami) i manifestem.
function makeDist(precacheUrls, { withSw = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pwa-dist-'))
  if (withSw) {
    const entries = precacheUrls.map((url) => `{"url":"${url}","revision":"abc"}`).join(',')
    writeFileSync(join(dir, 'sw.js'), `self.__WB_MANIFEST=[${entries}]`)
  }
  writeFileSync(join(dir, 'manifest.webmanifest'), '{}')
  return dir
}

function checkDist(urls, options) {
  const dir = makeDist(urls, options)
  try {
    return spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('bramka PWA przechodzi dla precache z JS, CSS i woff2 (#398)', () => {
  const result = checkDist(['assets/app-1.js', 'assets/app-1.css', 'fonts/inter-1.woff2'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /PWA OK/)
})

for (const [label, urls, message] of [
  ['brak woff2', ['assets/app-1.js', 'assets/app-1.css'], /woff2/],
  ['brak JS', ['assets/app-1.css', 'fonts/inter-1.woff2'], /nie zawiera żadnego pliku \.js\./],
  ['brak CSS', ['assets/app-1.js', 'fonts/inter-1.woff2'], /\.css/],
]) {
  test(`bramka PWA failuje (kod 1), gdy precache nie ma: ${label} (#398)`, () => {
    const result = checkDist(urls)
    assert.equal(result.status, 1)
    assert.match(result.stderr, message)
  })
}

test('bramka PWA czyta precache w formacie generateSW (url:"..." bez cudzysłowów) (#398)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pwa-dist-'))
  try {
    writeFileSync(
      join(dir, 'sw.js'),
      'precacheAndRoute([{url:"assets/app-1.js",revision:"abc"},{url:"assets/app-1.css",revision:"abc"},{url:"fonts/inter-1.woff2",revision:"abc"}])',
    )
    writeFileSync(join(dir, 'manifest.webmanifest'), '{}')
    const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /PWA OK/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bramka PWA failuje (kod 1), gdy brakuje dist/sw.js (#398)', () => {
  const result = checkDist([], { withSw: false })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /sw\.js/)
})

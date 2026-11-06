// Test transformacji stron dla Cordova: pod http://localhost ścieżki absolutne
// wskazują na root serwera, a nie na katalog aplikacji. Walidacja pilnuje
// kompletności www (index, admin, dokumenty, brak martwego PWA).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ADMIN_DIST,
  ADMIN_MOBILE_DIST,
  mobileProfile,
  removePwaArtifacts,
  toCordovaIndex,
  toCordovaPage,
  validateCordovaWww,
  WEB_DIST,
  WEB_MOBILE_DIST,
} from '../../../scripts/build-mobile.mjs'

const tempDir = () => mkdtempSync(join(tmpdir(), 'ordynariat-mobile-'))

test('zamienia absolutne ścieżki zasobów na względne', () => {
  const html = [
    '<!doctype html><html><head>',
    '<link rel="icon" href="/icons/icon-192.png" />',
    '<script src="/early-theme.js" defer></script>',
    '</head><body>',
    '<script type="module" src="./assets/app.js"></script>',
    '</body></html>',
  ].join('')

  const out = toCordovaIndex(html)

  assert.match(out, /href="\.\/icons\/icon-192\.png"/)
  assert.match(out, /src="\.\/early-theme\.js"/)
  assert.match(out, /src="\.\/assets\/app\.js"/)
})

test('nie zmienia adresów http(s) ani protokołu względnego', () => {
  const html =
    '<a href="https://example.com/x">x</a><a href="//cdn.example.com/x">y</a><img src="data:image/png;base64,AA" />'

  const out = toCordovaIndex(html)

  assert.match(out, /href="https:\/\/example\.com\/x"/)
  assert.match(out, /href="\/\/cdn\.example\.com\/x"/)
  assert.match(out, /src="data:image\/png;base64,AA"/)
})

test('dodaje cordova.js dokładnie raz', () => {
  const html = '<html><body><main>app</main></body></html>'

  const once = toCordovaIndex(html)
  const twice = toCordovaIndex(once)

  assert.equal((once.match(/src="cordova\.js"/g) ?? []).length, 1)
  assert.equal((twice.match(/src="cordova\.js"/g) ?? []).length, 1)
})

test('admin: zdejmuje prefiks /admin/ i dodaje ../cordova.js', () => {
  const html = [
    '<html><head>',
    '<link rel="manifest" href="/admin/manifest.webmanifest">',
    '<script type="module" src="/admin/assets/app.js"></script>',
    '<link rel="icon" href="/icons/icon-192.png">',
    '</head><body></body></html>',
  ].join('')

  const out = toCordovaPage(html, '/admin/')

  assert.match(out, /src="\.\/assets\/app\.js"/)
  assert.match(out, /href="\.\.\/icons\/icon-192\.png"/)
  assert.match(out, /src="\.\.\/cordova\.js"/)
  assert.doesNotMatch(out, /rel="manifest"/)
  assert.doesNotMatch(out, /\b(?:href|src)="\/(?!\/)/)
})

test('waliduje kompletny pakiet po transformacji', () => {
  const dir = tempDir()
  try {
    const index = toCordovaPage('<html><body><script src="/assets/app.js"></script></body></html>')
    const admin = toCordovaPage(
      '<html><body><script src="/admin/assets/app.js"></script></body></html>',
      '/admin/',
    )
    mkdirSync(join(dir, 'admin'), { recursive: true })
    mkdirSync(join(dir, 'documents'))
    writeFileSync(join(dir, 'index.html'), index)
    writeFileSync(join(dir, 'admin', 'index.html'), admin)
    writeFileSync(join(dir, 'documents', 'plan.pdf'), 'pdf')

    assert.doesNotThrow(() => validateCordovaWww({ wwwDir: dir }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('odrzuca admin/index.html bez cordova.js', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'admin'), { recursive: true })
    mkdirSync(join(dir, 'documents'))
    writeFileSync(join(dir, 'index.html'), '<script src="cordova.js"></script>')
    writeFileSync(join(dir, 'admin', 'index.html'), '<html></html>')
    writeFileSync(join(dir, 'documents', 'plan.pdf'), 'pdf')

    assert.throws(() => validateCordovaWww({ wwwDir: dir }), /cordova\.js/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('odrzuca brak dokumentów, gdy build ich wymaga', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'admin'), { recursive: true })
    writeFileSync(join(dir, 'index.html'), '<script src="cordova.js"></script>')
    writeFileSync(join(dir, 'admin', 'index.html'), '<script src="../cordova.js"></script>')

    assert.throws(() => validateCordovaWww({ wwwDir: dir }), /Brak dokumentów/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('jawny profil bez dokumentów nie wymaga www/documents', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'admin'), { recursive: true })
    writeFileSync(join(dir, 'index.html'), '<script src="cordova.js"></script>')
    writeFileSync(join(dir, 'admin', 'index.html'), '<script src="../cordova.js"></script>')

    assert.doesNotThrow(() => validateCordovaWww({ wwwDir: dir, requireDocuments: false }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('odrzuca martwy sw.js w www', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'admin'), { recursive: true })
    mkdirSync(join(dir, 'documents'))
    writeFileSync(join(dir, 'index.html'), '<script src="cordova.js"></script>')
    writeFileSync(join(dir, 'admin', 'index.html'), '<script src="../cordova.js"></script>')
    writeFileSync(join(dir, 'documents', 'plan.pdf'), 'pdf')
    writeFileSync(join(dir, 'sw.js'), '')

    assert.throws(() => validateCordovaWww({ wwwDir: dir }), /sw\.js/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('odrzuca martwy manifest w www', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'admin'), { recursive: true })
    mkdirSync(join(dir, 'documents'))
    writeFileSync(join(dir, 'index.html'), '<script src="cordova.js"></script>')
    writeFileSync(join(dir, 'admin', 'index.html'), '<script src="../cordova.js"></script>')
    writeFileSync(join(dir, 'documents', 'plan.pdf'), 'pdf')
    writeFileSync(join(dir, 'manifest.webmanifest'), '{}')

    assert.throws(() => validateCordovaWww({ wwwDir: dir }), /manifest\.webmanifest/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('usuwa martwe artefakty PWA', () => {
  const dir = tempDir()
  try {
    writeFileSync(join(dir, 'sw.js'), '')
    writeFileSync(join(dir, 'manifest.webmanifest'), '{}')

    removePwaArtifacts(dir)

    assert.equal(existsSync(join(dir, 'sw.js')), false)
    assert.equal(existsSync(join(dir, 'manifest.webmanifest')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('nie kopiuje manifestu PWA do HTML Cordovy', () => {
  const html = '<html><head><link rel="manifest" href="/manifest.webmanifest"></head><body></body></html>'

  const out = toCordovaIndex(html)

  assert.doesNotMatch(out, /manifest\.webmanifest/)
})

test('profil mobilny zapisuje hash, API emulatora i konta demo', () => {
  assert.deepEqual(mobileProfile({ apiUrl: 'http://10.0.2.2:8080', demoAccounts: 'true' }), {
    apiUrl: 'http://10.0.2.2:8080',
    routerMode: 'hash',
    demoAccounts: true,
    documents: true,
  })
  assert.equal(
    mobileProfile({ apiUrl: 'https://api.example.org', demoAccounts: 'false' }).demoAccounts,
    false,
  )
})

test('build mobilny używa osobnych katalogów niż web (brak nadpisania dist)', () => {
  assert.notEqual(WEB_MOBILE_DIST, WEB_DIST)
  assert.notEqual(ADMIN_MOBILE_DIST, ADMIN_DIST)
  assert.match(WEB_MOBILE_DIST, /dist-mobile$/)
  assert.match(ADMIN_MOBILE_DIST, /dist-mobile$/)
})

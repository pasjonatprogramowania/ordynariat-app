// Test transformacji stron dla Cordova: pod http://localhost ścieżki absolutne
// wskazują na root serwera, a nie na katalog aplikacji. Walidacja pilnuje
// kompletności www (index, admin, dokumenty, brak martwego PWA), profili
// dev/release (A-08) oraz podpisu i versionCode (A-09).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ADMIN_DIST,
  ADMIN_MOBILE_DIST,
  mobileProfile,
  applyConfigProfile,
  parseProfile,
  removePwaArtifacts,
  resolveMobileBuild,
  resolveSigningConfig,
  toCordovaIndex,
  toCordovaPage,
  validateCordovaWww,
  WEB_DIST,
  WEB_MOBILE_DIST,
  validateReleasePlatform,
} from '../../../scripts/build-mobile.mjs'

const tempDir = () => mkdtempSync(join(tmpdir(), 'ordynariat-mobile-'))
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
const devConfig = readFileSync(join(repoRoot, 'src-cordova', 'config.xml'), 'utf8')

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

test('config.xml: komentarze nie zawierają podwójnego myślnika (XML)', () => {
  for (const comment of devConfig.match(/<!--[\s\S]*?-->/g) ?? []) {
    assert.ok(!comment.slice(4, -3).includes('--'), `Niepoprawny komentarz XML: ${comment}`)
  }
})

test('profil: --release wygrywa, domyślnie dev, --dev i --release razem błąd', () => {
  assert.equal(parseProfile([]), 'dev')
  assert.equal(parseProfile(['--dev']), 'dev')
  assert.equal(parseProfile(['--release']), 'release')
  assert.throws(() => parseProfile(['--dev', '--release']), /jeden profil/)
})

test('release odrzuca VITE_PB_URL z http, dev je przyjmuje', () => {
  const httpEnv = { VITE_PB_URL: 'http://10.0.2.2:8080' }

  const dev = resolveMobileBuild({ profile: 'dev', env: httpEnv })
  assert.equal(dev.apiUrl, 'http://10.0.2.2:8080')
  assert.equal(dev.demoAccounts, 'true')

  assert.throws(
    () =>
      resolveMobileBuild({
        profile: 'release',
        env: { VITE_PB_URL: 'http://api.example.org', MOBILE_VERSION_CODE: '7' },
      }),
    /https:\/\//,
  )
})

test('release wymaga rosnącego versionCode i nie dopuszcza kont demo', () => {
  const https = 'https://api.example.org'

  assert.throws(
    () => resolveMobileBuild({ profile: 'release', env: { VITE_PB_URL: https } }),
    /MOBILE_VERSION_CODE/,
  )

  const build = resolveMobileBuild({
    profile: 'release',
    env: { VITE_PB_URL: https, MOBILE_VERSION_CODE: '42', MOBILE_VERSION_NAME: '1.2.3' },
  })
  assert.equal(build.versionCode, '42')
  assert.equal(build.versionName, '1.2.3')
  assert.equal(build.demoAccounts, 'false')

  assert.equal(
    resolveMobileBuild({
      profile: 'release',
      env: { VITE_PB_URL: https, GITHUB_RUN_NUMBER: '123' },
    }).versionCode,
    '123',
  )

  assert.throws(
    () =>
      resolveMobileBuild({
        profile: 'release',
        env: { VITE_PB_URL: https, MOBILE_VERSION_CODE: '1', VITE_DEMO_ACCOUNTS: 'true' },
      }),
    /kont demo/,
  )
})

test('release: scheme=https, cleartext=false, bez szerokiego allow-intent', () => {
  const out = applyConfigProfile(devConfig, 'release', {
    versionName: '1.2.3',
    versionCode: '42',
  })

  assert.match(out, /version="1\.2\.3"/)
  assert.match(out, /android-versionCode="42"/)
  assert.match(out, /<preference name="scheme" value="https"/)
  assert.match(out, /android:usesCleartextTraffic="false"/)
  assert.doesNotMatch(out, /usesCleartextTraffic="true"/)
  assert.doesNotMatch(out, /<allow-intent[^>]+href="https?:\/\//)
  for (const scheme of ['tel', 'mailto', 'geo', 'webcal']) {
    assert.match(out, new RegExp(`<allow-intent href="${scheme}:\\*"`))
  }
})

test('dev: zostaje scheme=http i cleartext dla emulatora', () => {
  const out = applyConfigProfile(devConfig, 'dev', { versionName: '0.1.0', versionCode: null })

  assert.match(out, /<preference name="scheme" value="http"/)
  assert.match(out, /android:usesCleartextTraffic="true"/)
  assert.match(out, /<allow-intent href="http:\/\/\*\/\*"/)
})

test('release: brak keystore lub hasła kończy się błędem bez sekretu w komunikacie', () => {
  const dir = tempDir()
  try {
    const keystore = join(dir, 'release.keystore')
    writeFileSync(keystore, 'keystore')

    const valid = resolveSigningConfig({
      ANDROID_KEYSTORE_PATH: keystore,
      ANDROID_KEYSTORE_PASSWORD: 'store-secret',
      ANDROID_KEY_ALIAS: 'ordynariat',
      ANDROID_KEY_PASSWORD: 'key-secret',
    })
    assert.equal(valid.android.release.keystore, keystore)
    assert.equal(valid.android.release.alias, 'ordynariat')

    assert.throws(
      () => resolveSigningConfig({ ANDROID_KEYSTORE_PATH: keystore }),
      (error) => /ANDROID_KEYSTORE_PASSWORD/.test(error.message) && !/store-secret/.test(error.message),
    )
    assert.throws(
      () =>
        resolveSigningConfig({
          ANDROID_KEYSTORE_PATH: join(dir, 'missing.keystore'),
          ANDROID_KEYSTORE_PASSWORD: 'store-secret',
          ANDROID_KEY_ALIAS: 'ordynariat',
          ANDROID_KEY_PASSWORD: 'key-secret',
        }),
      /nie istnieje/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('GPS_REQUIRED=false jest w package.json (cordova.plugins)', () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'src-cordova', 'package.json'), 'utf8'))
  assert.equal(pkg.cordova.plugins['cordova-plugin-geolocation'].GPS_REQUIRED, 'false')
})

test('release: walidacja faktycznego manifestu i configu platformy', () => {
  const dir = tempDir()
  const main = join(dir, 'app', 'src', 'main')
  try {
    mkdirSync(join(main, 'res', 'xml'), { recursive: true })
    const manifest = join(main, 'AndroidManifest.xml')
    const config = join(main, 'res', 'xml', 'config.xml')

    writeFileSync(manifest, '<manifest><application android:usesCleartextTraffic="true" /></manifest>')
    writeFileSync(config, '<preference name="scheme" value="https" />')
    assert.throws(() => validateReleasePlatform(dir), /usesCleartextTraffic=true/)

    writeFileSync(
      manifest,
      '<manifest><uses-feature android:name="android.hardware.location.gps" android:required="true" /><application android:usesCleartextTraffic="false" /></manifest>',
    )
    assert.throws(() => validateReleasePlatform(dir), /GPS/)

    writeFileSync(manifest, '<manifest><application android:usesCleartextTraffic="false" /></manifest>')
    writeFileSync(config, '<preference name="scheme" value="http" />')
    assert.throws(() => validateReleasePlatform(dir), /scheme=https/)

    writeFileSync(config, '<preference name="scheme" value="https" />')
    assert.doesNotThrow(() => validateReleasePlatform(dir))

    writeFileSync(config, '<preference name="scheme" value="https" /><allow-intent href="http://*/*" />')
    assert.throws(() => validateReleasePlatform(dir), /allow-intent/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

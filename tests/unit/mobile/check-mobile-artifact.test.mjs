// Bramka artefaktu mobilnego (A-13/A-16): kompletność www, profil hash/demo
// i brak adresu localhost w zbudowanym JS.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkMobileArtifact, DEFAULT_API_URL } from '../../../scripts/check-mobile-artifact.mjs'
import { MOBILE_PROFILE_FILE } from '../../../scripts/build-mobile.mjs'

const tempDir = () => mkdtempSync(join(tmpdir(), 'ordynariat-artifact-'))

const makeWww = (mutate = () => {}) => {
  const dir = tempDir()
  const files = {
    'index.html': '<html><body><script src="cordova.js"></script></body></html>',
    'admin/index.html': '<html><body><script src="../cordova.js"></script></body></html>',
    'documents/plan.pdf': 'pdf',
    'assets/app.js': `const api = '${DEFAULT_API_URL}';`,
    [MOBILE_PROFILE_FILE]: JSON.stringify({
      apiUrl: DEFAULT_API_URL,
      routerMode: 'hash',
      demoAccounts: true,
    }),
  }
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  mutate(dir)
  return dir
}

const withWww = (mutate, assertion) => {
  const dir = makeWww(mutate)
  try {
    assertion(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('przyjmuje kompletny artefakt mobilny', () => {
  withWww(undefined, (dir) => {
    const result = checkMobileArtifact({ wwwDir: dir })
    assert.equal(result.profile.routerMode, 'hash')
    assert.equal(result.profile.apiUrl, DEFAULT_API_URL)
    assert.equal(result.profile.demoAccounts, true)
  })
})

test('odrzuca brak admin/index.html', () => {
  withWww(
    (dir) => rmSync(join(dir, 'admin', 'index.html')),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /admin[\\/]index\.html/),
  )
})

test('odrzuca admin/index.html bez cordova.js', () => {
  withWww(
    (dir) => writeFileSync(join(dir, 'admin', 'index.html'), '<html></html>'),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /cordova\.js/),
  )
})

test('odrzuca brak dokumentów', () => {
  withWww(
    (dir) => rmSync(join(dir, 'documents'), { recursive: true }),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /Brak dokumentów/),
  )
})

test('odrzuca martwy sw.js i manifest PWA', () => {
  withWww(
    (dir) => {
      writeFileSync(join(dir, 'sw.js'), '')
      writeFileSync(join(dir, 'manifest.webmanifest'), '{}')
    },
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /sw\.js|manifest/),
  )
})

test('odrzuca absolutne ścieżki zasobów', () => {
  withWww(
    (dir) =>
      writeFileSync(
        join(dir, 'index.html'),
        '<script src="cordova.js"></script><script src="/assets/app.js"></script>',
      ),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /Absolutna ścieżka/),
  )
})

test('odrzuca profil bez hash routera', () => {
  withWww(
    (dir) =>
      writeFileSync(
        join(dir, MOBILE_PROFILE_FILE),
        JSON.stringify({ apiUrl: DEFAULT_API_URL, routerMode: 'history', demoAccounts: true }),
      ),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /routerMode=history/),
  )
})

test('odrzuca profil z innym adresem API', () => {
  withWww(
    (dir) =>
      writeFileSync(
        join(dir, MOBILE_PROFILE_FILE),
        JSON.stringify({ apiUrl: 'http://localhost:8080', routerMode: 'hash', demoAccounts: true }),
      ),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /apiUrl=/),
  )
})

test('odrzuca JS z localhost:8080 zamiast API emulatora', () => {
  withWww(
    (dir) =>
      writeFileSync(
        join(dir, 'assets', 'app.js'),
        `const api = '${DEFAULT_API_URL}'; const wrong = 'http://localhost:8080';`,
      ),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /localhost:8080/),
  )
})

test('odrzuca brak profilu mobilnego', () => {
  withWww(
    (dir) => rmSync(join(dir, MOBILE_PROFILE_FILE)),
    (dir) => assert.throws(() => checkMobileArtifact({ wwwDir: dir }), /mobile-build\.json/),
  )
})

test('jawny profil bez dokumentów przechodzi bez www/documents', () => {
  withWww(
    (dir) => {
      rmSync(join(dir, 'documents'), { recursive: true })
      writeFileSync(
        join(dir, MOBILE_PROFILE_FILE),
        JSON.stringify({
          apiUrl: DEFAULT_API_URL,
          routerMode: 'hash',
          demoAccounts: true,
          documents: false,
        }),
      )
    },
    (dir) => assert.doesNotThrow(() => checkMobileArtifact({ wwwDir: dir })),
  )
})

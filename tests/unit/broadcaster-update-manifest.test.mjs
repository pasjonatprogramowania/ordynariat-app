import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildManifest,
  isNewerVersion,
  PLATFORM_KEYS,
  readCurrentManifest,
} from '../../scripts/broadcaster-update-manifest.mjs'

const REPO = 'pasjonatprogramowania/ordynariat-app'
const TAG = 'broadcaster-desktop-v0.2.0-build.12'
const PUB_DATE = '2026-12-22T10:00:00Z'

// Nazwy paczek odpowiadają temu, co produkuje Tauri dla NSIS, AppImage i macOS app.tar.gz.
const COMPLETE_ASSETS = [
  { name: 'Nadawca_0.2.0_x64-setup.exe', signature: 'sig-windows' },
  { name: 'Nadawca_0.2.0_amd64.AppImage', signature: 'sig-linux' },
  { name: 'Nadawca.app.tar.gz', signature: 'sig-darwin' },
]

function manifest(overrides = {}) {
  return buildManifest({
    version: '0.2.0',
    notes: 'Poprawki',
    pubDate: PUB_DATE,
    repo: REPO,
    tag: TAG,
    assets: COMPLETE_ASSETS,
    ...overrides,
  })
}

test('buildManifest: komplet podpisów daje poprawny manifest', () => {
  assert.deepEqual(manifest(), {
    version: '0.2.0',
    notes: 'Poprawki',
    pub_date: PUB_DATE,
    platforms: {
      'windows-x86_64-nsis': {
        signature: 'sig-windows',
        url: `https://github.com/${REPO}/releases/download/${TAG}/Nadawca_0.2.0_x64-setup.exe`,
      },
      'linux-x86_64-appimage': {
        signature: 'sig-linux',
        url: `https://github.com/${REPO}/releases/download/${TAG}/Nadawca_0.2.0_amd64.AppImage`,
      },
      'darwin-aarch64-app': {
        signature: 'sig-darwin',
        url: `https://github.com/${REPO}/releases/download/${TAG}/Nadawca.app.tar.gz`,
      },
    },
  })
})

test('buildManifest: brak podpisu platformy rzuca błąd z jej nazwą', () => {
  const assets = COMPLETE_ASSETS.filter((asset) => !asset.name.endsWith('.AppImage'))
  assert.throws(() => manifest({ assets }), /linux-x86_64-appimage/)
})

test('buildManifest: nazwy paczek ze spacjami są zakodowane w URL', () => {
  const assets = COMPLETE_ASSETS.map((asset) =>
    asset.name.endsWith('.exe') ? { ...asset, name: 'Nadawca 0.2.0 x64-setup.exe' } : asset,
  )
  const result = manifest({ assets })
  assert.equal(
    result.platforms['windows-x86_64-nsis'].url,
    `https://github.com/${REPO}/releases/download/${TAG}/Nadawca%200.2.0%20x64-setup.exe`,
  )
})

test('buildManifest: nie emituje ogólnych kluczy platform', () => {
  assert.deepEqual(Object.keys(manifest().platforms).sort(), [...PLATFORM_KEYS].sort())
  assert.ok(!Object.keys(manifest().platforms).includes('windows-x86_64'))
  assert.ok(!Object.keys(manifest().platforms).includes('linux-x86_64'))
})

test('isNewerVersion: starsza wersja nie zastępuje nowszej', () => {
  assert.equal(isNewerVersion('0.1.0', '0.2.0'), false)
  assert.equal(isNewerVersion('0.2.0', '0.2.0'), false)
  assert.equal(isNewerVersion('0.2.1', '0.2.0'), true)
  assert.equal(isNewerVersion('0.10.0', '0.9.9'), true)
  assert.equal(isNewerVersion('1.0.0', '1.0.0-beta.1'), true)
})

test('readCurrentManifest: uszkodzony albo bez wersji manifest ostrzega i jest traktowany jak brak', () => {
  const dir = mkdtempSync(join(tmpdir(), 'broadcaster-manifest-'))
  const warn = mock.method(console, 'warn', () => {})
  try {
    const corrupt = join(dir, 'corrupt.json')
    writeFileSync(corrupt, '{ to nie jest JSON')
    const noVersion = join(dir, 'no-version.json')
    writeFileSync(noVersion, JSON.stringify({ platforms: {} }))
    const valid = join(dir, 'valid.json')
    writeFileSync(valid, JSON.stringify({ version: '0.2.0' }))

    assert.equal(readCurrentManifest(corrupt), null)
    assert.equal(readCurrentManifest(noVersion), null)
    assert.equal(readCurrentManifest(join(dir, 'missing.json')), null)
    assert.equal(warn.mock.callCount(), 2)

    assert.equal(readCurrentManifest(valid).version, '0.2.0')
  } finally {
    warn.mock.restore()
    rmSync(dir, { recursive: true, force: true })
  }
})

// Sidecary aplikacji nadawcy (#609, #610, ADR-0109): manifest, nazwy plików Tauri
// i pobieranie z weryfikacją SHA-256. Testy korzystają tylko z lokalnego serwera HTTP.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fetchSidecars,
  sidecarFileName,
  validateManifest,
  verifySha256,
} from '../../../scripts/fetch-broadcaster-sidecars.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const MANIFEST_PATH = join(ROOT, 'apps', 'broadcaster-desktop', 'sidecars-manifest.json')
const TARGET = 'x86_64-unknown-linux-gnu'

const readManifest = () => JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

test('validateManifest akceptuje prawdziwy manifest sidecarów', () => {
  assert.equal(validateManifest(readManifest()), true)
})

test('validateManifest odrzuca zły SHA-256, http:// i brak pola', () => {
  const badSha = readManifest()
  badSha.sidecars.cloudflared.targets['x86_64-pc-windows-msvc'].sha256 = 'a'.repeat(63)
  assert.throws(() => validateManifest(badSha), /sha256/)

  const badUrl = readManifest()
  badUrl.sidecars.ffmpeg.targets['x86_64-unknown-linux-gnu'].url = 'http://example.org/ffmpeg.tar.xz'
  assert.throws(() => validateManifest(badUrl), /https/)

  const missing = readManifest()
  delete missing.sidecars.cloudflared.targets['x86_64-pc-windows-msvc'].binary
  assert.throws(() => validateManifest(missing), /binary/)
})

test('sidecarFileName: Windows z .exe, Linux i macOS bez', () => {
  assert.equal(
    sidecarFileName('cloudflared', 'x86_64-pc-windows-msvc'),
    'cloudflared-x86_64-pc-windows-msvc.exe',
  )
  assert.equal(sidecarFileName('ffmpeg', 'x86_64-pc-windows-msvc'), 'ffmpeg-x86_64-pc-windows-msvc.exe')
  assert.equal(
    sidecarFileName('cloudflared', 'x86_64-unknown-linux-gnu'),
    'cloudflared-x86_64-unknown-linux-gnu',
  )
  assert.equal(sidecarFileName('ffmpeg', 'aarch64-apple-darwin'), 'ffmpeg-aarch64-apple-darwin')
})

test('verifySha256 akceptuje zgodny plik i rzuca przy niezgodnym', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sidecar-sha-'))
  try {
    const file = join(dir, 'tool')
    const payload = Buffer.from('zawartość testowa')
    writeFileSync(file, payload)
    assert.equal(verifySha256(file, sha256(payload)), sha256(payload))
    assert.throws(() => verifySha256(file, '0'.repeat(64)), /SHA-256/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('fetchSidecars: raw z lokalnego serwera HTTP zapisuje plik po zgodnym SHA-256', async (t) => {
  const payload = Buffer.from('sidecar-binary-payload')
  const server = createServer((request, response) => {
    if (request.url === '/tool') {
      response.writeHead(200)
      response.end(payload)
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
  const { port } = server.address()
  const outDir = mkdtempSync(join(tmpdir(), 'sidecar-out-'))
  t.after(() => {
    server.close()
    rmSync(outDir, { recursive: true, force: true })
  })

  const manifest = {
    sidecars: {
      tool: {
        version: '1.2.3',
        license: 'MIT',
        source: 'https://example.org/tool',
        targets: {
          [TARGET]: {
            url: `http://127.0.0.1:${port}/tool`,
            sha256: sha256(payload),
            format: 'raw',
            binary: 'tool',
          },
        },
      },
    },
  }

  const placed = await fetchSidecars({ manifest, target: TARGET, outDir })
  const destination = join(outDir, sidecarFileName('tool', TARGET))
  assert.equal(placed.length, 1)
  assert.equal(placed[0].file, destination)
  assert.deepEqual(readFileSync(destination), payload)
})

test('fetchSidecars: niezgodny SHA-256 rzuca i nie tworzy pliku docelowego', async (t) => {
  const payload = Buffer.from('uszkodzona binarka')
  const server = createServer((request, response) => {
    response.writeHead(request.url === '/tool' ? 200 : 404)
    response.end(request.url === '/tool' ? payload : '')
  })
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
  const { port } = server.address()
  const outDir = mkdtempSync(join(tmpdir(), 'sidecar-out-bad-'))
  t.after(() => {
    server.close()
    rmSync(outDir, { recursive: true, force: true })
  })

  const manifest = {
    sidecars: {
      tool: {
        version: '1.2.3',
        license: 'MIT',
        targets: {
          [TARGET]: {
            url: `http://127.0.0.1:${port}/tool`,
            sha256: '0'.repeat(64),
            format: 'raw',
            binary: 'tool',
          },
        },
      },
    },
  }

  await assert.rejects(() => fetchSidecars({ manifest, target: TARGET, outDir }), /SHA-256/)
  assert.equal(existsSync(join(outDir, sidecarFileName('tool', TARGET))), false)
})

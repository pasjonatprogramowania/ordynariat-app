// B-14: eksport treści do JSON — pozytywny, RODO, tryb personal, idempotencja.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from './_server.mjs'
import { makePilgrimageApi, superToken, uid } from './_auth.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const EXPORT_SCRIPT = join(ROOT, 'apps', 'api', 'seed', 'export.mjs')
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || 'admin@example.com'
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345'

const { base, cleanup } = await ensureTestServer({ port: 8100, env: { APP_ENV: 'test' } })
const outDirs = []
let lastExportAt = 0
after(() => {
  for (const d of outDirs) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      // katalog już usunięty — nic do roboty
    }
  }
  cleanup()
})

function runExport(extraArgs = []) {
  // B-02: wbudowany limiter PB `*:auth` (2 logowania / 3 s z jednego IP) jest
  // aktywny na każdym serwerze — eksport loguje się przy każdym przebiegu,
  // więc serie bez odstępu dostają 429. Czekamy na koniec okna.
  const wait = 3500 - (Date.now() - lastExportAt)
  if (wait > 0) {
    execFileSync(process.execPath, ['-e', `setTimeout(()=>{},${wait})`], { stdio: 'ignore' })
  }
  lastExportAt = Date.now()
  const outDir = mkdtempSync(join(tmpdir(), 'ordynariat-export-'))
  outDirs.push(outDir)
  const out = execFileSync('node', [EXPORT_SCRIPT, '--out', outDir, ...extraArgs], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PB_URL: base,
      PB_ADMIN_EMAIL: ADMIN_EMAIL,
      PB_ADMIN_PASSWORD: ADMIN_PASSWORD,
    },
  })
  return { outDir, out }
}

function readJson(outDir, name) {
  return JSON.parse(readFileSync(join(outDir, name), 'utf8'))
}

// Fixtury: 1 pielgrzymka + 1 pieśń o znanym slugu/tytule.
const token = await superToken(base)
const pilgrimage = await makePilgrimageApi(base, token)
const songSlug = `s-${uid()}`
const songTitle = 'Piesn eksportowa B-14'
{
  const r = await fetch(`${base}/api/collections/songs/records`, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pilgrimage: pilgrimage.id,
      slug: songSlug,
      title: songTitle,
      lines: [{ text: 'La la la', chords: 'C G' }],
      is_published: true,
    }),
  })
  assert.equal(r.status, 200, `tworzenie piesni: ${await r.text()}`)
}

test('eksport domyslny tworzy pilgrimages.json i songs.json ze znanym rekordem (B-14)', () => {
  const { outDir, out } = runExport()
  assert.match(out, /OK: eksport/)
  for (const name of ['pilgrimages.json', 'songs.json']) {
    assert.ok(existsSync(join(outDir, name)), `brak pliku ${name}`)
  }
  const pilgrimages = readJson(outDir, 'pilgrimages.json')
  const songs = readJson(outDir, 'songs.json')
  assert.ok(pilgrimages.length >= 1)
  assert.ok(songs.length >= 1)
  assert.ok(pilgrimages.some((p) => p.id === pilgrimage.id))
  assert.ok(songs.some((s) => s.slug === songSlug && s.title === songTitle))
})

test('eksport domyslny NIE tworzy users.json ani participants.json — brak danych osobowych (B-14)', () => {
  const { outDir } = runExport()
  assert.ok(!existsSync(join(outDir, 'users.json')), 'users.json nie powinien powstac')
  assert.ok(!existsSync(join(outDir, 'participants.json')), 'participants.json nie powinien powstac')
})

test('eksport z --include-personal tworzy users.json (B-14)', () => {
  const { outDir, out } = runExport(['--include-personal'])
  assert.match(out, /Z danymi osobowymi/)
  assert.ok(existsSync(join(outDir, 'users.json')), 'brak pliku users.json')
  assert.ok(Array.isArray(readJson(outDir, 'users.json')))
})

test('drugi przebieg daje te same liczby rekordow — idempotencja (B-14)', () => {
  const first = runExport()
  const second = runExport()
  const names = readdirSync(first.outDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
  assert.deepEqual(
    readdirSync(second.outDir)
      .filter((f) => f.endsWith('.json'))
      .sort(),
    names,
  )
  for (const name of names) {
    assert.equal(
      readJson(second.outDir, name).length,
      readJson(first.outDir, name).length,
      `rozna liczba rekordow w ${name}`,
    )
  }
})

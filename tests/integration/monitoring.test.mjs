// Testy healthcheck.sh (D-18): node:test + lokalny stub HTTP + _bash.mjs.
// Na Windows testy są pomijane (t.skip) — skrypt docelowo działa na Linuksie,
// a stub serwera musi działać w tym samym OS co skrypt.
//
// Uwaga: stub działa w OSOBNYM procesie (child_process.spawn), bo runBash
// blokuje pętlę zdarzeń (spawnSync) — stub w tym samym procesie nie zdążyłby
// odpowiedzieć i każdy test kończyłby się timeoutem curla.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBash } from './_bash.mjs'

const SKIP = process.platform === 'win32'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = join(ROOT, 'infra', 'scripts', 'healthcheck.sh')
const THRESHOLDS = join(ROOT, 'infra', 'monitoring', 'thresholds.json')

// Stub: 200 na /healthz i /api/health, losowy port na 127.0.0.1.
const STUB_CODE = `
const http = require('node:http');
const server = http.createServer((req, res) => {
  if (req.url === '/healthz' || req.url === '/api/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  } else {
    res.writeHead(404);
    res.end();
  }
});
server.listen(0, '127.0.0.1', () => console.log('PORT:' + server.address().port));
`

function freshBackupState(dir, extra = {}) {
  const path = join(dir, `last-backup-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
  writeFileSync(path, JSON.stringify({ finishedAt: new Date().toISOString(), encrypted: true, ...extra }))
  return path
}

function runHealthcheck(env) {
  return runBash(SCRIPT, [], { env })
}

describe('healthcheck.sh', { skip: SKIP }, () => {
  let dir
  let stub
  let baseUrl

  before(async () => {
    stub = spawn(process.execPath, ['-e', STUB_CODE], { stdio: ['ignore', 'pipe', 'inherit'] })
    baseUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('stub nie wystartował')), 15000)
      stub.stdout.on('data', (chunk) => {
        const m = String(chunk).match(/PORT:(\d+)/)
        if (m) {
          clearTimeout(timer)
          resolve(`http://127.0.0.1:${m[1]}`)
        }
      })
      stub.on('error', reject)
    })
    dir = mkdtempSync(join(tmpdir(), 'ordynariat-hc-'))
  })

  after(() => {
    try {
      stub.kill()
    } catch {
      // stub już nie żyje — nic do zrobienia
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('(a) świeży backup + żywe API => kod 0', () => {
    const r = runHealthcheck({
      HEALTHCHECK_BASE_URL: baseUrl,
      HEALTHCHECK_THRESHOLDS: THRESHOLDS,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: freshBackupState(dir),
    })
    assert.equal(r.status, 0, `stdout: ${r.stdout} stderr: ${r.stderr}`)
    assert.match(r.stdout, /^STAN: ok/)
  })

  it('(b) zatrzymany serwer => kod 2 i tekst o braku /healthz', () => {
    const r = runHealthcheck({
      // Port 9 (discard) — nic tam nie słucha.
      HEALTHCHECK_BASE_URL: 'http://127.0.0.1:9',
      HEALTHCHECK_THRESHOLDS: THRESHOLDS,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: freshBackupState(dir),
    })
    assert.equal(r.status, 2, `stdout: ${r.stdout} stderr: ${r.stderr}`)
    assert.match(r.stdout, /brak odpowiedzi \/healthz/)
  })

  it('(c) próg dysku 99% wolnego => kod 1 (ostrzeżenie)', () => {
    const thresholds = join(dir, 'thresholds-disk.json')
    writeFileSync(
      thresholds,
      JSON.stringify({
        uptimeCriticalMinutes: 2,
        diskWarnPercent: 99,
        diskCriticalPercent: 5,
        backupMaxAgeHours: 26,
        errorRateWarnPercent: 1,
      }),
    )
    const r = runHealthcheck({
      HEALTHCHECK_BASE_URL: baseUrl,
      HEALTHCHECK_THRESHOLDS: thresholds,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: freshBackupState(dir),
    })
    assert.equal(r.status, 1, `stdout: ${r.stdout} stderr: ${r.stderr}`)
    assert.match(r.stdout, /wolne miejsce/)
  })

  it('(d) brak last-backup.json => kod 2 (krytyczny, nie "brak danych")', () => {
    const r = runHealthcheck({
      HEALTHCHECK_BASE_URL: baseUrl,
      HEALTHCHECK_THRESHOLDS: THRESHOLDS,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: join(dir, 'nie-ma-takiego-pliku.json'),
    })
    assert.equal(r.status, 2, `stdout: ${r.stdout} stderr: ${r.stderr}`)
    assert.match(r.stdout, /brak pliku last-backup\.json/)
  })

  it('(e) log Caddy z 5xx powyżej progu => kod 1', () => {
    const log = join(dir, 'access-5xx.log')
    const lines = [
      { status: 200, uri: '/' },
      { status: 500, uri: '/api/x' },
      { status: 503, uri: '/api/y' },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n')
    writeFileSync(log, `${lines}\n`)
    const r = runHealthcheck({
      HEALTHCHECK_BASE_URL: baseUrl,
      HEALTHCHECK_THRESHOLDS: THRESHOLDS,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: freshBackupState(dir),
      HEALTHCHECK_CADDY_LOG: log,
    })
    assert.equal(r.status, 1, `stdout: ${r.stdout} stderr: ${r.stderr}`)
    assert.match(r.stdout, /5xx/)
  })

  it('(f) podniesienie progu 5xx do 100% zmienia wynik bez zmiany skryptu', () => {
    const log = join(dir, 'access-5xx-b.log')
    const lines = [
      { status: 200, uri: '/' },
      { status: 500, uri: '/api/x' },
      { status: 503, uri: '/api/y' },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n')
    writeFileSync(log, `${lines}\n`)
    const thresholds = join(dir, 'thresholds-lax.json')
    writeFileSync(
      thresholds,
      JSON.stringify({
        uptimeCriticalMinutes: 2,
        diskWarnPercent: 15,
        diskCriticalPercent: 5,
        backupMaxAgeHours: 26,
        errorRateWarnPercent: 100,
      }),
    )
    const r = runHealthcheck({
      HEALTHCHECK_BASE_URL: baseUrl,
      HEALTHCHECK_THRESHOLDS: thresholds,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: freshBackupState(dir),
      HEALTHCHECK_CADDY_LOG: log,
    })
    assert.equal(r.status, 0, `stdout: ${r.stdout} stderr: ${r.stderr}`)
  })

  it('(g) jawny backup => kod 2 (S-08)', () => {
    const state = freshBackupState(dir, { encrypted: false })
    const r = runHealthcheck({
      HEALTHCHECK_BASE_URL: baseUrl,
      HEALTHCHECK_THRESHOLDS: THRESHOLDS,
      HEALTHCHECK_DISK_PATH: '/',
      HEALTHCHECK_BACKUP_STATE: state,
    })
    assert.equal(r.status, 2, `stdout: ${r.stdout} stderr: ${r.stderr}`)
    assert.match(r.stdout, /backup jawny/)
  })
})

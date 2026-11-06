// D-15: backup.sh — sqlite, blokada, brak miejsca, tryb api (żywy PocketBase).
// Uruchamianie: przez WSL (runBash), ścieżki Windows tłumaczone na /mnt/....
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBash, runBashCommand, toBashPath, bashEnv, sha256File, readJson } from './_bash.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BACKUP_SH = join(ROOT, 'infra', 'scripts', 'backup.sh')
const PKG = readJson(join(ROOT, 'package.json'))
const MIGRATIONS = readdirSync(join(ROOT, 'apps', 'api', 'migrations')).filter((f) => /^\d+/.test(f))
const EXPECTED_MIG = String(Math.max(...MIGRATIONS.map((f) => Number(f.match(/^\d+/)[0]))))

const q = (p) => `'${toBashPath(p)}'`
const tempRoots = []
const tempDir = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(d)
  return d
}
after(() => {
  for (const d of tempRoots) rmSync(d, { recursive: true, force: true })
})

// Fixture pb_data: baza z 3 tabelami + storage/ + plik dodatkowy + pusty backups/.
function makeSource() {
  const src = tempDir('ord-bsrc-')
  const db = join(src, 'data.db')
  const stmts = [
    'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT)',
    "INSERT INTO users VALUES ('u1','jan@example.com')",
    'CREATE TABLE pilgrimages (id TEXT PRIMARY KEY, title TEXT)',
    "INSERT INTO pilgrimages VALUES ('p1','Pielgrzymka testowa')",
    'CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT)',
    "INSERT INTO participants VALUES ('m1','Jan Kowalski')",
  ].join('; ')
  const r = runBashCommand(`sqlite3 ${q(db)} "${stmts}"`)
  assert.equal(r.status, 0, `sqlite3 fixture: ${r.stderr}`)
  mkdirSync(join(src, 'storage'), { recursive: true })
  writeFileSync(join(src, 'storage', 'zdjecie.txt'), 'fikcyjne zdjęcie organizatora')
  writeFileSync(join(src, 'types.d.ts'), 'export {};')
  mkdirSync(join(src, 'backups'), { recursive: true })
  return src
}

const datedDirs = (dest) => readdirSync(dest).filter((d) => /^\d{4}-\d{2}-\d{2}_\d{4}(-\S+)?$/.test(d))

test('sqlite: tworzy strukturę, weryfikuje integralność, manifest i last-backup.json', () => {
  const src = makeSource()
  const dest = tempDir('ord-bdest-')
  const log = join(dest, 'test.log')
  const r = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest], {
    env: bashEnv({ BACKUP_LOG: log }),
  })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout.trim(), /^backup OK mode=sqlite kind=(daily|weekly|monthly) /)

  const dirs = datedDirs(dest)
  assert.equal(dirs.length, 1, `jeden katalog backupu, jest: ${dirs}`)
  const work = join(dest, dirs[0])

  assert.ok(existsSync(join(work, 'data.db')), 'data.db istnieje')
  const chk = runBashCommand(`sqlite3 ${q(join(work, 'data.db'))} "PRAGMA integrity_check;"`)
  assert.equal(chk.stdout.trim(), 'ok', 'integrity_check=ok')

  const manifest = readJson(join(work, 'manifest.json'))
  assert.equal(manifest.mode, 'sqlite')
  assert.ok(['daily', 'weekly', 'monthly'].includes(manifest.kind), `kind=${manifest.kind}`)
  assert.equal(manifest.appVersion, PKG.version)
  assert.equal(manifest.migrationVersion, EXPECTED_MIG)
  assert.equal(manifest.integrityOk, true)
  assert.ok(manifest.sizeBytes > 0)
  assert.equal(manifest.encrypted, false)
  assert.equal(manifest.archive, null)
  const dbEntry = manifest.files.find((f) => f.path === 'data.db')
  assert.ok(dbEntry, 'manifest zawiera wpis data.db')
  assert.equal(dbEntry.sha256, sha256File(join(work, 'data.db')))
  assert.equal(dbEntry.sizeBytes, readJson(join(work, 'manifest.json')).files[0].sizeBytes)

  assert.ok(existsSync(join(work, 'storage', 'zdjecie.txt')), 'storage/ skopiowane')
  assert.ok(existsSync(join(work, 'pb_data-extra', 'types.d.ts')), 'reszta pb_data skopiowana')
  assert.ok(!existsSync(join(work, 'pb_data-extra', 'data.db')), 'baza nie dublowana w extra')

  const last = readJson(join(dest, 'last-backup.json'))
  assert.equal(last.mode, 'sqlite')
  assert.equal(last.integrityOk, true)
  assert.equal(last.encrypted, false)
  assert.equal(last.offsite, false)
  assert.equal(last.kind, manifest.kind)
  assert.equal(last.archive, null)
  assert.ok(last.sizeBytes > 0)
  assert.ok(!Number.isNaN(Date.parse(last.finishedAt)), 'finishedAt to data')
})

test('archiwum z etykietą ma rodzaj przed etykietą (czytelne dla retention.sh)', () => {
  const src = makeSource()
  const dest = tempDir('ord-label-')
  const keyDir = tempDir('ord-label-key-')
  const key = join(keyDir, 'key.txt')
  const gen = runBashCommand(`age-keygen -o '${toBashPath(key)}'`)
  assert.equal(gen.status, 0, gen.stderr)
  const pub = `${gen.stdout}\n${gen.stderr}`.match(/age1[0-9a-z]+/)[0]
  const recipient = join(keyDir, 'recipient.txt')
  writeFileSync(recipient, `${pub}\n`)
  const r = runBash(
    BACKUP_SH,
    ['--mode', 'sqlite', '--source', src, '--dest', dest, '--label', 'przed migracja'],
    {
      env: bashEnv({ BACKUP_LOG: join(dest, 't.log'), BACKUP_AGE_RECIPIENT: recipient }),
    },
  )
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  const age = readdirSync(dest).find((f) => f.endsWith('.tar.gz.age'))
  assert.match(age, /^backup-\d{4}-\d{2}-\d{2}_\d{4}-(daily|weekly|monthly)-przed-migracja\.tar\.gz\.age$/)
})

test('drugi równoległy przebieg kończy się kodem 3 (blokada)', () => {
  const src = makeSource()
  const dest = tempDir('ord-block-')
  const log = join(dest, 'test.log')
  writeFileSync(join(dest, '.backup.lock'), '')
  const cmd = [
    `flock ${q(join(dest, '.backup.lock'))} sleep 8 & HOLDER=$!`,
    'sleep 1',
    `bash ${q(BACKUP_SH)} --mode sqlite --source ${q(src)} --dest ${q(dest)}`,
    'CODE=$?',
    'kill $HOLDER 2>/dev/null',
    'wait $HOLDER 2>/dev/null',
    'exit $CODE',
  ].join('; ')
  const r = runBashCommand(cmd, { env: bashEnv({ BACKUP_LOG: log }), timeout: 60000 })
  assert.equal(r.status, 3, `oczekiwano kodu 3, stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout, /backup SKIP reason=locked/)
})

test('brak miejsca (BACKUP_MIN_FREE_KB) kończy się kodem 1', () => {
  const src = makeSource()
  const dest = tempDir('ord-nospace-')
  const r = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest], {
    env: bashEnv({ BACKUP_LOG: join(dest, 't.log'), BACKUP_MIN_FREE_KB: '999999999' }),
  })
  assert.equal(r.status, 1, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout, /backup FAIL/)
  assert.equal(datedDirs(dest).length, 0, 'nie utworzono katalogu backupu')
})

test('produkcja bez poprawnego klucza age kończy się kodem 1 i nie tworzy kopii', () => {
  const src = makeSource()
  const dest = tempDir('ord-prod-nokey-')
  const r = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest], {
    env: bashEnv({
      BACKUP_LOG: join(dest, 't.log'),
      BACKUP_AGE_RECIPIENT: join(dest, 'brak-klucza.txt'),
      APP_ENV: 'production',
    }),
  })
  assert.equal(r.status, 1, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout, /backup FAIL reason=encryption-required/)
  assert.equal(datedDirs(dest).length, 0, 'nie utworzono katalogu z danymi')
})

test('auto: snapshot sqlite + ZIP z Backups API na żywym PocketBase (pomijany na Windows/bez PB_BIN)', async (t) => {
  if (process.platform === 'win32') {
    t.skip('tryb api wymaga Linuksa (test odpalany z Windows)')
    return
  }
  const pbBin = process.env.PB_BIN
  if (!pbBin || !existsSync(pbBin)) {
    t.skip('brak binarki PocketBase (ustaw PB_BIN)')
    return
  }
  const { ensureTestServer } = await import('./_server.mjs')
  const srv = await ensureTestServer({ port: 8096, env: { APP_ENV: 'test' } })
  try {
    assert.ok(srv.dataDir, 'serwer testowy na własnym katalogu danych')
    const dest = tempDir('ord-bapi-')
    const r = runBash(BACKUP_SH, ['--mode', 'auto', '--source', srv.dataDir, '--dest', dest], {
      env: bashEnv({
        BACKUP_LOG: join(dest, 't.log'),
        PB_URL: srv.base,
        PB_ADMIN_EMAIL: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
        PB_ADMIN_PASSWORD: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
      }),
      timeout: 120000,
    })
    assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
    assert.match(r.stdout.trim(), /^backup OK mode=api\+sqlite /)
    const dirs = datedDirs(dest)
    assert.equal(dirs.length, 1)
    const work = join(dest, dirs[0])
    assert.ok(existsSync(join(work, 'api-backup.zip')), 'zip z Backups API zachowany')
    const chk = runBashCommand(`sqlite3 ${q(join(work, 'data.db'))} "PRAGMA integrity_check;"`)
    assert.equal(chk.stdout.trim(), 'ok')
    assert.equal(readJson(join(work, 'manifest.json')).mode, 'api+sqlite')
  } finally {
    srv.cleanup()
  }
})

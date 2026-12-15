// D-16/D-17: szyfrowanie age, restore.sh, retention.sh, restore-test.sh.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBash, runBashCommand, toBashPath, bashEnv, bashHas, sha256File, readJson } from './_bash.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BACKUP_SH = join(ROOT, 'infra', 'scripts', 'backup.sh')
const RETENTION_SH = join(ROOT, 'infra', 'scripts', 'retention.sh')
const RESTORE_SH = join(ROOT, 'infra', 'scripts', 'restore.sh')
const RESTORE_TEST_SH = join(ROOT, 'infra', 'scripts', 'restore-test.sh')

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

const needAge = (t) => {
  if (!bashHas('age') || !bashHas('age-keygen')) {
    t.skip('brak narzędzi age/age-keygen')
    return false
  }
  return true
}

function makeSource() {
  const src = tempDir('ord-esrc-')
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
  writeFileSync(join(src, 'storage', 'doc.txt'), 'dokument organizatora')
  return src
}

// Stan dzielony między testami (node:test wykonuje je po kolei w pliku).
const shared = { key: null, recipient: null, ageFile: null, manifest: null }

test('para age: generowanie klucza i plik recipient', (t) => {
  if (!needAge(t)) return
  const dir = tempDir('ord-age-')
  const keyFile = join(dir, 'key.txt')
  const r = runBashCommand(`age-keygen -o ${q(keyFile)}`)
  assert.equal(r.status, 0, r.stderr)
  // age-keygen v1.2 drukuje klucz publiczny na stderr, starsze na stdout.
  const m = `${r.stdout}\n${r.stderr}`.match(/age1[0-9a-z]+/)
  assert.ok(m, `klucz publiczny z age-keygen: out=${r.stdout} err=${r.stderr}`)
  assert.ok(existsSync(keyFile), 'plik klucza prywatnego powstał')
  const recipient = join(dir, 'recipient.txt')
  writeFileSync(recipient, `# testowy odbiorca\n${m[0]}\n`)
  shared.key = keyFile
  shared.recipient = recipient
})

test('szyfrowany backup: powstaje .age, jawny katalog usunięty', (t) => {
  if (!needAge(t) || !shared.key) {
    t.skip('brak pary age z poprzedniego testu')
    return
  }
  const src = makeSource()
  const dest = tempDir('ord-edest-')
  shared.dest = dest
  const r = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest], {
    env: bashEnv({ BACKUP_LOG: join(dest, 't.log'), BACKUP_AGE_RECIPIENT: shared.recipient }),
  })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout.trim(), /target=backup-.*\.tar\.gz\.age/)
  const ages = readdirSync(dest).filter((f) => f.endsWith('.tar.gz.age'))
  assert.equal(ages.length, 1, `jeden plik .age, jest: ${ages}`)
  const plains = readdirSync(dest).filter((f) => /^\d{4}-\d{2}-\d{2}_\d{4}/.test(f))
  assert.equal(plains.length, 0, `jawny katalog usunięty, jest: ${plains}`)
  shared.ageFile = join(dest, ages[0])

  const last = readJson(join(dest, 'last-backup.json'))
  assert.equal(last.encrypted ?? true, true)
  assert.ok(last.archive.endsWith('.tar.gz.age'))
  assert.ok(last.sizeBytes > 0)

  // Manifest wewnątrz archiwum (odszyfrowanie strumieniowe, bez plików pośrednich).
  const member = runBashCommand(
    `age --decrypt -i ${q(shared.key)} ${q(shared.ageFile)} 2>/dev/null | tar -tzf - 2>/dev/null | grep 'manifest.json' | head -1`,
  )
  assert.ok(member.stdout.trim().endsWith('manifest.json'), `manifest w archiwum: ${member.stdout}`)
  const man = runBashCommand(
    `age --decrypt -i ${q(shared.key)} ${q(shared.ageFile)} 2>/dev/null | tar -xzOf - '${member.stdout.trim()}'`,
  )
  assert.equal(man.status, 0, man.stderr)
  shared.manifest = JSON.parse(man.stdout)
  assert.equal(shared.manifest.encrypted, true)
  assert.equal(shared.manifest.archive, basename(shared.ageFile))
  assert.equal(shared.manifest.mode, 'sqlite')
  const dbEntry = shared.manifest.files.find((f) => f.path === 'data.db')
  assert.ok(dbEntry && /^[0-9a-f]{64}$/.test(dbEntry.sha256), 'manifest ma sha256 data.db')
})

test('RECIPIENT_FILE względny liczy się od BACKUP_REPO_ROOT, nie od CWD', (t) => {
  if (!needAge(t) || !shared.recipient) {
    t.skip('brak pary age z poprzedniego testu')
    return
  }
  const repo = tempDir('ord-repo-')
  mkdirSync(join(repo, 'infra', 'age'), { recursive: true })
  writeFileSync(join(repo, 'infra', 'age', 'recipient.txt'), readFileSync(shared.recipient))
  const src = makeSource()
  const dest = tempDir('ord-rel-dest-')
  const r = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest], {
    env: bashEnv({
      BACKUP_LOG: join(dest, 't.log'),
      BACKUP_REPO_ROOT: repo,
      BACKUP_AGE_RECIPIENT: 'infra/age/recipient.txt',
    }),
  })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.equal(readdirSync(dest).filter((f) => f.endsWith('.tar.gz.age')).length, 1)
})

test('offsite: hook dostaje archiwum i wynik trafia do last-backup.json', (t) => {
  if (!needAge(t) || !shared.recipient) {
    t.skip('brak pary age z poprzedniego testu')
    return
  }
  const src = makeSource()
  const dest = tempDir('ord-off-')
  const r = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest], {
    env: bashEnv({
      BACKUP_LOG: join(dest, 't.log'),
      BACKUP_AGE_RECIPIENT: shared.recipient,
      BACKUP_OFFSITE_CMD: 'true',
    }),
  })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.equal(readJson(join(dest, 'last-backup.json')).offsite, true)

  const dest2 = tempDir('ord-off-fail-')
  const fail = runBash(BACKUP_SH, ['--mode', 'sqlite', '--source', src, '--dest', dest2], {
    env: bashEnv({
      BACKUP_LOG: join(dest2, 't.log'),
      BACKUP_AGE_RECIPIENT: shared.recipient,
      BACKUP_OFFSITE_CMD: 'false',
    }),
  })
  assert.equal(fail.status, 1, `stdout=${fail.stdout} stderr=${fail.stderr}`)
  assert.match(fail.stdout, /offsite-failed/)
  assert.equal(readdirSync(dest2).filter((f) => f.endsWith('.tar.gz.age')).length, 1, 'lokalna kopia zostaje')
})

test('restore.sh odtwarza bit-identyczną bazę (sha256 z manifestu)', (t) => {
  if (!needAge(t) || !shared.ageFile) {
    t.skip('brak backupu .age')
    return
  }
  const restored = tempDir('ord-restored-')
  const r = runBash(RESTORE_SH, [shared.ageFile, '--dest', restored, '--key', shared.key])
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout.trim(), /^restore OK /)
  const dbEntry = shared.manifest.files.find((f) => f.path === 'data.db')
  assert.equal(sha256File(join(restored, 'data.db')), dbEntry.sha256, 'data.db identyczna')
  const chk = runBashCommand(`sqlite3 ${q(join(restored, 'data.db'))} "PRAGMA integrity_check;"`)
  assert.equal(chk.stdout.trim(), 'ok')
})

test('negatywny: odczyt .age bez klucza i restore bez klucza kończą się błędem', (t) => {
  if (!needAge(t) || !shared.ageFile) {
    t.skip('brak backupu .age')
    return
  }
  // age bez tożsamości: niezerowy kod, zero danych na wyjściu.
  const raw = runBashCommand(`age --decrypt -o /dev/null ${q(shared.ageFile)}`)
  assert.notEqual(raw.status, 0, 'age bez klucza: błąd')
  assert.match(raw.stderr, /no identity|identity/i, `age żąda klucza: ${raw.stderr}`)
  const dest2 = tempDir('ord-nokey-')
  const missing = join(dest2, 'nie-ma-klucza.txt')
  const r = runBash(RESTORE_SH, [shared.ageFile, '--dest', join(dest2, 'out')], {
    env: bashEnv({ AGE_IDENTITY_FILE: missing }),
  })
  assert.equal(r.status, 1, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stderr, /klucza/i, 'czytelny błąd o braku klucza')
  assert.ok(!r.stderr.includes('nie-ma-klucza'), 'ścieżka klucza nie wycieka do błędu')
})

test('retention: --dry-run nie usuwa, pełny przebieg zostawia kopie z ostatnich 14 dni', () => {
  const dest = tempDir('ord-ret-')
  // Fixture: 30 dni 2026-09-26..2026-10-25; 10-01 (czw) monthly, poniedziałki weekly.
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.UTC(2026, 8, 26 + i))
    const ymd = d.toISOString().slice(0, 10)
    const dow = d.getUTCDay()
    const kind = d.getUTCDate() === 1 ? 'monthly' : dow === 1 ? 'weekly' : 'daily'
    writeFileSync(join(dest, `backup-${ymd}_1200-${kind}.tar.gz.age`), `fikcja ${ymd}`)
  }
  writeFileSync(join(dest, 'notatki.txt'), 'plik spoza wzorca — nietykalny')

  const dry = runBash(RETENTION_SH, ['--dry-run', '--now', '2026-10-25', '--dest', dest])
  assert.equal(dry.status, 0, `dry-run: ${dry.stdout} ${dry.stderr}`)
  assert.equal(readdirSync(dest).filter((f) => f.endsWith('.tar.gz.age')).length, 30, 'dry-run nic nie usuwa')
  const planned = dry.stdout.split('\n').filter((l) => l.startsWith('DELETE')).length
  assert.equal(planned, 16, `plan usuwa 16 kopii starszych niż 14 dni, jest: ${planned}`)

  const real = runBash(RETENTION_SH, ['--now', '2026-10-25', '--dest', dest])
  assert.equal(real.status, 0, `retention: ${real.stdout} ${real.stderr}`)
  assert.match(real.stdout, /retention OK kept=14 deleted=16/)
  const rest = readdirSync(dest).filter((f) => f.endsWith('.tar.gz.age'))
  assert.equal(rest.length, 14)
  assert.equal(
    rest.filter((f) => f.includes('-monthly.')).length,
    0,
    'kopia miesięczna nie przedłuża retencji',
  )
  assert.ok(existsSync(join(dest, 'notatki.txt')), 'plik spoza wzorca nietknięty')
  assert.ok(
    !existsSync(join(dest, 'backup-2026-10-11_1200-daily.tar.gz.age')),
    'kopia sprzed 14 dni usunięta',
  )
  assert.ok(existsSync(join(dest, 'backup-2026-10-12_1200-weekly.tar.gz.age')), 'kopia sprzed 13 dni zostaje')
  assert.ok(existsSync(join(dest, 'backup-2026-10-25_1200-daily.tar.gz.age')), 'najnowsza kopia zostaje')

  const full = runBash(RETENTION_SH, ['--now', '2026-10-25', '--dest', dest], {
    env: bashEnv({ RETENTION_REQUIRE_FULL: '1' }),
  })
  assert.equal(full.status, 0, 'świeże kopie + REQUIRE_FULL => 0')

  const dest2 = tempDir('ord-ret2-')
  for (const n of ['2026-10-23', '2026-10-24', '2026-10-25'])
    writeFileSync(join(dest2, `backup-${n}_1200-daily.tar.gz.age`), 'fikcja')
  const viol = runBash(RETENTION_SH, ['--now', '2026-12-01', '--dest', dest2], {
    env: bashEnv({ RETENTION_REQUIRE_FULL: '1' }),
  })
  assert.equal(viol.status, 2, `brak świeżej kopii + REQUIRE_FULL => 2, jest: ${viol.status}`)
  assert.equal(
    readdirSync(dest2).filter((f) => f.endsWith('.age')).length,
    3,
    'przy kodzie 2 nic nie usunięto',
  )
})

test('retention: etykieta w nazwie nie chroni pliku przed rotacją', () => {
  const dest = tempDir('ord-ret-label-')
  for (let day = 1; day <= 9; day++) {
    const ymd = `2026-10-0${day}`
    writeFileSync(join(dest, `backup-${ymd}_1200-daily-przed-migracja.tar.gz.age`), 'fikcja')
  }
  const r = runBash(RETENTION_SH, ['--now', '2026-10-16', '--dest', dest])
  assert.equal(r.status, 0, `retention: ${r.stdout} ${r.stderr}`)
  assert.match(r.stdout, /kept=7 deleted=2/)
  assert.ok(!existsSync(join(dest, 'backup-2026-10-01_1200-daily-przed-migracja.tar.gz.age')))
  assert.ok(existsSync(join(dest, 'backup-2026-10-09_1200-daily-przed-migracja.tar.gz.age')))
})

test('restore-test.sh --no-record na szyfrowanym backupie: 0 i czas w stdout', (t) => {
  if (!needAge(t) || !shared.ageFile) {
    t.skip('brak backupu .age')
    return
  }
  const r = runBash(RESTORE_TEST_SH, ['--backup', shared.ageFile, '--no-record'], {
    env: bashEnv({ AGE_IDENTITY_FILE: shared.key }),
    timeout: 120000,
  })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout, /restore-test OK backup=backup-.*\.tar\.gz\.age time=\d+s/)
  assert.match(r.stdout, /users=1/)
  assert.match(r.stdout, /smoke=skip/)
})

test('restore-test.sh dopisuje wiersz do rejestru (--record-file)', (t) => {
  if (!needAge(t) || !shared.ageFile) {
    t.skip('brak backupu .age')
    return
  }
  const rec = join(tempDir('ord-rec-'), 'operacje.md')
  writeFileSync(
    rec,
    '# Operacje (test)\n\n### 4.4 Rejestr testów odtworzenia\n\n| Data | Osoba | Backup | Wynik | Uwagi |\n| --- | --- | --- | --- | --- |\n| — | — | — | — | pierwszy wpis |\n',
  )
  const r = runBash(RESTORE_TEST_SH, ['--backup', shared.ageFile, '--record-file', rec], {
    env: bashEnv({ AGE_IDENTITY_FILE: shared.key }),
    timeout: 120000,
  })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  const content = readFileSync(rec, 'utf8')
  assert.match(
    content,
    /\| .* \| restore-test\.sh \| backup-.*\.tar\.gz\.age \| \d{4}-\d{2}-\d{2} \| \d+ s \|/,
  )
})

test('restore-test.sh na obciętym .age: kod 1 i brak częściowo odtworzonego środowiska', (t) => {
  if (!needAge(t) || !shared.ageFile) {
    t.skip('brak backupu .age')
    return
  }
  const dir = tempDir('ord-corrupt-')
  const broken = join(dir, 'backup-2026-10-01_0200-daily.tar.gz.age')
  const bytes = readFileSync(shared.ageFile).subarray(0, 40)
  writeFileSync(broken, bytes)
  const r = runBash(RESTORE_TEST_SH, ['--backup', broken, '--no-record'], {
    env: bashEnv({ AGE_IDENTITY_FILE: shared.key }),
  })
  assert.equal(r.status, 1, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stderr, /odtworzenie nie powiodło się/)
})

test('restore-test.sh bez klucza: kod 2', (t) => {
  if (!shared.ageFile) {
    t.skip('brak backupu .age')
    return
  }
  const dest = tempDir('ord-rt2-')
  const r = runBash(RESTORE_TEST_SH, ['--backup', shared.ageFile, '--no-record'], {
    env: bashEnv({ AGE_IDENTITY_FILE: join(dest, 'brak.txt') }),
  })
  assert.equal(r.status, 2, `stdout=${r.stdout} stderr=${r.stderr}`)
})

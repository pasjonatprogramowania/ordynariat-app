// Unieważnienie wszystkich sesji (#739): skrypt rotuje tokenKey każdego rekordu
// users i _superusers w jednej transakcji, a dokumentacja prowadzi przez
// zatrzymanie API, skrypt i ponowny start.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const ROOT = join(import.meta.dirname, '..', '..')
const SCRIPT = join(ROOT, 'infra/scripts/revoke-all-sessions.mjs')
const SEKRETY = join(ROOT, 'docs/architecture/sekrety.md')

const USERS = [
  {
    id: 'u1',
    email: 'jan.przyklad@example.com',
    password: 'hash-1',
    tokenKey: 'stary-klucz-1',
    created: '2026-01-01 00:00:00.000Z',
  },
  {
    id: 'u2',
    email: 'anna.przyklad@example.org',
    password: 'hash-2',
    tokenKey: 'stary-klucz-2',
    created: '2026-01-02 00:00:00.000Z',
  },
]
const SUPERUSERS = [
  {
    id: 's1',
    email: 'admin@example.com',
    password: 'hash-s1',
    tokenKey: 'stary-klucz-s1',
    created: '2026-01-03 00:00:00.000Z',
  },
]
const PUSH_WORKERS = [
  {
    id: 'pw1',
    email: 'push@example.com',
    password: 'hash-pw1',
    tokenKey: 'stary-klucz-pw1',
    created: '2026-01-04 00:00:00.000Z',
  },
]
const MEDIA_WORKERS = [
  {
    id: 'mw1',
    email: 'media@example.org',
    password: 'hash-mw1',
    tokenKey: 'stary-klucz-mw1',
    created: '2026-01-05 00:00:00.000Z',
  },
]

const COLUMNS = 'id, email, password, tokenKey, created'

function query(file, sql, ...args) {
  const db = new DatabaseSync(file)
  try {
    return db.prepare(sql).all(...args)
  } finally {
    db.close()
  }
}

function createTable(file, name, rows) {
  const db = new DatabaseSync(file)
  try {
    db.exec(
      `CREATE TABLE ${name} (id TEXT PRIMARY KEY, email TEXT NOT NULL, password TEXT NOT NULL, tokenKey TEXT NOT NULL, created TEXT NOT NULL)`,
    )
    db.exec(`CREATE UNIQUE INDEX idx_tokenKey_${name} ON ${name} (tokenKey)`)
    const insert = db.prepare(`INSERT INTO ${name} (${COLUMNS}) VALUES (?, ?, ?, ?, ?)`)
    for (const row of rows) insert.run(row.id, row.email, row.password, row.tokenKey, row.created)
  } finally {
    db.close()
  }
}

// Baza w katalogu tymczasowym; `null` oznacza, że tabeli nie tworzymy.
function withDatabase(
  run,
  { users = USERS, superusers = SUPERUSERS, pushWorkers = PUSH_WORKERS, mediaWorkers = MEDIA_WORKERS } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-revoke-'))
  const file = join(dir, 'data.db')
  try {
    if (users) createTable(file, 'users', users)
    if (superusers) createTable(file, '_superusers', superusers)
    if (pushWorkers) createTable(file, 'push_worker', pushWorkers)
    if (mediaWorkers) createTable(file, 'media_worker', mediaWorkers)
    return run(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function revoke(file) {
  return spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, PB_DB: file },
  })
}

function rowsOf(file, table) {
  return query(file, `SELECT ${COLUMNS} FROM ${table} ORDER BY id`)
}

function withoutTokenKey(rows) {
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    password: row.password,
    created: row.created,
  }))
}

test('skrypt zmienia tokenKey każdego konta na unikalną wartość o długości 30–60 znaków', () => {
  withDatabase((file) => {
    const result = revoke(file)
    assert.equal(result.status, 0, result.stderr)
    assert.match(
      result.stdout,
      /Unieważniono sesje: users 2, _superusers 1, push_worker 1, media_worker 1\. Teraz uruchom api\./,
    )
    for (const [table, before] of [
      ['users', USERS],
      ['_superusers', SUPERUSERS],
      ['push_worker', PUSH_WORKERS],
      ['media_worker', MEDIA_WORKERS],
    ]) {
      const after = rowsOf(file, table)
      assert.equal(after.length, before.length, table)
      for (const [index, row] of after.entries()) {
        assert.notEqual(row.tokenKey, before[index].tokenKey, `${table}: klucz się zmienił`)
        assert.match(row.tokenKey, /^[0-9a-f]{30,60}$/, `${table}: długość 30–60`)
      }
      assert.equal(new Set(after.map((row) => row.tokenKey)).size, after.length, `${table}: klucze unikalne`)
    }
  })
})

test('skrypt zmienia tylko tokenKey, reszta kolumn zostaje', () => {
  withDatabase((file) => {
    const tables = ['users', '_superusers', 'push_worker', 'media_worker']
    const before = Object.fromEntries(tables.map((table) => [table, withoutTokenKey(rowsOf(file, table))]))
    assert.equal(revoke(file).status, 0)
    for (const table of tables) {
      assert.deepEqual(withoutTokenKey(rowsOf(file, table)), before[table], table)
    }
  })
})

test('brak pliku bazy: kod 1, komunikat BŁĄD i plik nie powstaje', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-revoke-'))
  const file = join(dir, 'brak.db')
  try {
    const result = revoke(file)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /BŁĄD: .*Baza bez zmian\./)
    assert.equal(existsSync(file), false, 'skrypt nie tworzy pustej bazy')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('brak którejkolwiek z czterech tabel: kod 1, komunikat BŁĄD i baza bez zmian', () => {
  for (const missing of ['users', '_superusers', 'push_worker', 'media_worker']) {
    withDatabase(
      (file) => {
        const before = missing === 'users' ? null : rowsOf(file, 'users')
        const result = revoke(file)
        assert.equal(result.status, 1, missing)
        assert.match(result.stderr, /BŁĄD: .*Baza bez zmian\./)
        if (before) assert.deepEqual(rowsOf(file, 'users'), before, missing)
      },
      {
        users: missing === 'users' ? null : USERS,
        superusers: missing === '_superusers' ? null : SUPERUSERS,
        pushWorkers: missing === 'push_worker' ? null : PUSH_WORKERS,
        mediaWorkers: missing === 'media_worker' ? null : MEDIA_WORKERS,
      },
    )
  }
})

test('błąd UPDATE ostatniej tabeli wycofuje całą transakcję (users bez zmian)', () => {
  withDatabase((file) => {
    const db = new DatabaseSync(file)
    try {
      db.exec(
        "CREATE TRIGGER fail_media_worker BEFORE UPDATE ON media_worker BEGIN SELECT RAISE(ABORT, 'brak zapisu'); END",
      )
    } finally {
      db.close()
    }
    const tables = ['users', '_superusers', 'push_worker', 'media_worker']
    const before = Object.fromEntries(tables.map((table) => [table, rowsOf(file, table)]))
    const result = revoke(file)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /BŁĄD: .*Baza bez zmian\./)
    assert.doesNotMatch(result.stdout, /Unieważniono sesje/)
    for (const table of tables) {
      assert.deepEqual(rowsOf(file, table), before[table], table)
    }
  })
})

test('wynik skryptu nie zawiera adresów e-mail', () => {
  withDatabase((file) => {
    const result = revoke(file)
    assert.equal(result.status, 0)
    assert.doesNotMatch(result.stdout + result.stderr, /[^\s@]+@[^\s@]+/)
  })
})

function sectionOf(heading, endPattern) {
  const text = readFileSync(SEKRETY, 'utf8')
  const start = text.indexOf(heading)
  assert.notEqual(start, -1, `brak sekcji ${heading}`)
  const end = text.indexOf(endPattern, start + heading.length)
  return text.slice(start, end === -1 ? undefined : end)
}

test('sekrety.md § 4.3 nie odsyła do nieistniejącego pola „Auth token secret”', () => {
  assert.doesNotMatch(sectionOf('### 4.3 ', '\n### '), /Auth token secret/)
})

test('sekrety.md § 4.3: skrypt po zatrzymaniu API, potem API i restart workerów', () => {
  const section = sectionOf('### 4.3 ', '\n### ')
  const stop = section.indexOf('$DC stop api &&')
  const script = section.indexOf('revoke-all-sessions.mjs', stop)
  const up = section.indexOf('$DC up -d --wait api && $DC restart push-worker media-worker')
  assert.notEqual(stop, -1, 'brak stop api')
  assert.notEqual(script, -1, 'brak skryptu po stop api')
  assert.notEqual(up, -1, 'brak up api i restartu workerów')
  assert.ok(stop < script && script < up, 'kolejność: stop api -> skrypt -> up api + restart workerów')
  assert.match(section, /push-worker[^.]*po błędzie/i)
  assert.match(section, /200[^.]*pustą listą/i)
})

test('sekrety.md § 6: zabezpieczenie dowodów przed pierwszym wdrożeniem', () => {
  const section = sectionOf('## 6. ', '\n## ')
  const evidence = section.indexOf('incydenty.md')
  const deploy = section.indexOf('up -d')
  assert.notEqual(evidence, -1, 'brak kroku dowodów')
  assert.notEqual(deploy, -1, 'brak kroku wdrożenia')
  assert.ok(evidence < deploy, 'dowody przed pierwszym up')
})

// PR-12: restore do nazwanego wolumenu Docker + właściciel 1000:1000.
// Test wymaga Dockera; bez niego jest pomijany (nie każdy runner go ma).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBash, runBashCommand, toBashPath, bashHas } from './_bash.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RESTORE_SH = join(ROOT, 'infra', 'scripts', 'restore.sh')
const q = (p) => `'${toBashPath(p)}'`
const tempRoots = []
const tempDir = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(d)
  return d
}
const VOLUME = `ordynariat-restore-test-${process.pid}`
let dockerReady = false

function dockerAvailable() {
  if (!bashHas('docker')) return false
  const r = runBashCommand('docker info >/dev/null 2>&1')
  if (r.status !== 0) return false
  // Obraz pomocniczy musi być dostępny; inaczej test środowiskowy, nie kod.
  return (
    runBashCommand(
      'docker image inspect alpine:3.21 >/dev/null 2>&1 || docker pull alpine:3.21 >/dev/null 2>&1',
    ).status === 0
  )
}

after(() => {
  if (dockerReady) runBashCommand(`docker volume rm -f ${q(VOLUME)}`)
  for (const d of tempRoots) rmSync(d, { recursive: true, force: true })
})

test('restore.sh --volume: dane w wolumenie, właściciel 1000:1000, blokada bez --force', (t) => {
  if (!dockerAvailable()) {
    t.skip('brak Dockera lub obrazu alpine:3.21')
    return
  }
  dockerReady = true
  const src = tempDir('ord-vol-src-')
  const db = join(src, 'data.db')
  const fixture = runBashCommand(
    `sqlite3 ${q(db)} "CREATE TABLE users (id TEXT PRIMARY KEY); INSERT INTO users VALUES ('u1'); CREATE TABLE pilgrimages (id TEXT PRIMARY KEY); CREATE TABLE participants (id TEXT PRIMARY KEY);"`,
  )
  assert.equal(fixture.status, 0, fixture.stderr)
  mkdirSync(join(src, 'storage'), { recursive: true })
  writeFileSync(join(src, 'storage', 'plik.txt'), 'dane')

  const create = runBashCommand(`docker volume create ${q(VOLUME)}`)
  assert.equal(create.status, 0, create.stderr)

  const r = runBash(RESTORE_SH, [src, '--volume', VOLUME, '--force'], { timeout: 180000 })
  assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`)
  assert.match(r.stdout, new RegExp(`restore OK volume=${VOLUME} integrity=ok`))

  const owner = runBashCommand(
    `docker run --rm -v ${q(`${VOLUME}:/data`)} alpine:3.21 stat -c '%u:%g' /data/data.db`,
  )
  assert.equal(owner.status, 0, owner.stderr)
  assert.equal(owner.stdout.trim(), '1000:1000', 'właściciel plików jak użytkownik pocketbase')

  const content = runBashCommand(
    `docker run --rm -v ${q(`${VOLUME}:/data`)} alpine:3.21 cat /data/storage/plik.txt`,
  )
  assert.equal(content.stdout.trim(), 'dane')

  // Drugi przebieg bez --force: wolumen jest niepusty, restore musi odmówić.
  const again = runBash(RESTORE_SH, [src, '--volume', VOLUME], { timeout: 180000 })
  assert.equal(again.status, 1, `stdout=${again.stdout} stderr=${again.stderr}`)
  assert.match(again.stderr, /niepusty/)
})

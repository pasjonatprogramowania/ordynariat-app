// Bramka migracji (B-13): migracje na CZYSTYM katalogu danych w temp OS
// (nigdy w repo), pobranie schematu przez API i porównanie
// z apps/api/migrations/expected-schema.json.
// Uruchomienie: node scripts/check-migrations.mjs [--update] [--pb <binarka>]
// Wymaga binarki PocketBase 0.40.5 (domyślnie szuka PB_BIN albo ./pocketbase.exe).
// Kod wyjścia: 0 przy zgodności, 1 przy błędzie migracji albo różnicy schematu.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS_DIR = join(ROOT, 'apps', 'api', 'migrations')
const EXPECTED_PATH = join(MIGRATIONS_DIR, 'expected-schema.json')
const UPDATE = process.argv.includes('--update')
const pbFlag = process.argv.find((a) => a.startsWith('--pb='))
const PB_BIN = pbFlag?.slice(5) || process.env.PB_BIN || join(ROOT, 'pocketbase.exe')

const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || 'check@example.com'
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || 'check-check-12345'
const PORT = process.env.PB_CHECK_PORT || '8097'
const BASE = `http://127.0.0.1:${PORT}`

// Tryb dev PocketBase włącza się sam, gdy binarka leży w katalogu tymczasowym (os.TempDir),
// i loguje każde zapytanie SQL: `migrate up` wypisuje wtedy ponad 1 MiB, czyli więcej niż
// domyślny `maxBuffer` spawnSync (ENOBUFS przerywa proces, #502). Wywołania mają więc jawne
// `--dev=false`, a limit zostaje jako zabezpieczenie.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024

/** Uruchamia PocketBase; `secretArgs` trafiają do polecenia, ale nigdy do komunikatu błędu. */
function run(bin, args, secretArgs = []) {
  // Bez powłoki; `bin` to ścieżka PocketBase z PB_BIN, a nie dane użytkownika.
  // nosemgrep: javascript.lang.security.detect-child-process
  const r = spawnSync(bin, [...args, ...secretArgs], { encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES })
  if (r.status !== 0) {
    const cause = r.error ? `\nPrzyczyna: ${r.error.code ?? r.error.message}` : ''
    // Wyjątek, a nie process.exit: `finally` niżej musi usunąć katalog danych.
    throw new Error(`${bin} ${args.join(' ')}${cause}\n${r.stdout}\n${r.stderr}`)
  }
  return r.stdout
}

function waitForHealth(proc, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = async () => {
      try {
        const r = await fetch(`${BASE}/api/health`)
        if (r.status === 200) return resolve()
      } catch {
        // jeszcze nie wstał
      }
      if (proc.exitCode !== null) return reject(new Error('serwer zakończył się przedwcześnie'))
      if (Date.now() - start > timeoutMs) return reject(new Error('timeout oczekiwania na /api/health'))
      setTimeout(tick, 500)
    }
    tick()
  })
}

// Normalizacja: tylko nasze kolekcje, pola posortowane, bez identyfikatorów systemowych.
function normalize(collections) {
  const ours = [
    'users',
    'pilgrimages',
    'groups',
    'participants',
    'songs',
    'prayers',
    'plan_days',
    'events',
    'map_points',
    'map_routes',
    'news',
    'people',
    'pilgrimage_documents',
    'drive_links',
    'content_imports',
    'idempotency_keys',
    'user_points',
    'favorites',
    'push_subscriptions',
    'access_logs',
    'email_messages',
    'feedback',
    'feedback_settings',
    'security_events',
    'push_outbox',
    'recording_categories',
    'recordings',
    'recording_sources',
    'media_worker',
    'push_worker',
    'chat_rooms',
    'chat_polls',
    'chat_messages',
    'chat_reactions',
    'chat_poll_votes',
    'chat_push_outbox',
    'chat_pins',
    'chat_room_prefs',
    'chat_attendance_checks',
    'chat_attendance_entries',
    'chat_attendance_tokens',
    'chat_user_keys',
    'chat_key_backups',
    'chat_device_pairings',
    'chat_room_keys',
    'chat_message_archive',
    'chat_mention_groups',
  ]
  const out = {}
  for (const c of collections) {
    if (!ours.includes(c.name)) continue
    const fields = {}
    for (const f of [...c.fields].sort((a, b) => a.name.localeCompare(b.name))) {
      if (f.name === 'id') continue
      fields[f.name] = f.type
    }
    out[c.name] = {
      type: c.type,
      fields,
      indexes: [...(c.indexes || [])].sort(),
      listRule: c.listRule ?? null,
      viewRule: c.viewRule ?? null,
      createRule: c.createRule ?? null,
      updateRule: c.updateRule ?? null,
      deleteRule: c.deleteRule ?? null,
    }
  }
  return { collections: Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))) }
}

function diffSchemas(expected, actual) {
  const diffs = []
  const en = Object.keys(expected.collections)
  const an = Object.keys(actual.collections)
  for (const n of en.filter((x) => !an.includes(x))) diffs.push(`- brak kolekcji: ${n}`)
  for (const n of an.filter((x) => !en.includes(x))) diffs.push(`+ nowa kolekcja: ${n}`)
  for (const n of en.filter((x) => an.includes(x))) {
    const e = expected.collections[n]
    const a = actual.collections[n]
    if (e.type !== a.type) diffs.push(`~ ${n}: typ ${e.type} -> ${a.type}`)
    for (const f of Object.keys(e.fields)) {
      if (!(f in a.fields)) diffs.push(`- ${n}: brak pola ${f} (${e.fields[f]})`)
      else if (e.fields[f] !== a.fields[f]) diffs.push(`~ ${n}.${f}: typ ${e.fields[f]} -> ${a.fields[f]}`)
    }
    for (const f of Object.keys(a.fields)) {
      if (!(f in e.fields)) diffs.push(`+ ${n}: nowe pole ${f} (${a.fields[f]})`)
    }
    for (const i of e.indexes) if (!a.indexes.includes(i)) diffs.push(`- ${n}: brak indeksu ${i}`)
    for (const i of a.indexes) if (!e.indexes.includes(i)) diffs.push(`+ ${n}: nowy indeks ${i}`)
    for (const r of ['listRule', 'viewRule', 'createRule', 'updateRule', 'deleteRule']) {
      if (e[r] !== a[r]) diffs.push(`~ ${n}.${r}: ${JSON.stringify(e[r])} -> ${JSON.stringify(a[r])}`)
    }
  }
  return diffs
}

let tempBase = tmpdir()
if (process.platform === 'win32') {
  const local = join(ROOT, '.vite-tmp')
  try {
    mkdirSync(local, { recursive: true })
    process.env.TMP = local
    process.env.TEMP = local
    tempBase = local
  } catch {
    /* fallback do tmpdir() */
  }
}
const dataDir = mkdtempSync(join(tempBase, 'ordynariat-check-'))
console.log(`Katalog danych: ${dataDir}`)
let server = null
try {
  console.log('1/4 migrate up na czystej bazie...')
  run(PB_BIN, ['migrate', 'up', '--dev=false', `--dir=${dataDir}`, `--migrationsDir=${MIGRATIONS_DIR}`])
  console.log('   migracje OK')

  console.log('2/4 superuser upsert + serve...')
  run(PB_BIN, ['superuser', 'upsert', '--dev=false', `--dir=${dataDir}`], [ADMIN_EMAIL, ADMIN_PASSWORD])
  // Wyjście serwera nie jest czytane: `pipe` bez odczytu zapełniłby bufor potoku i zablokował PocketBase (#504).
  server = spawn(
    PB_BIN,
    [
      'serve',
      '--dev=false',
      `--http=127.0.0.1:${PORT}`,
      `--dir=${dataDir}`,
      `--migrationsDir=${MIGRATIONS_DIR}`,
    ],
    { stdio: 'ignore', env: process.env },
  )
  await waitForHealth(server)
  console.log('   serwer healthy')

  console.log('3/4 pobranie schematu...')
  const auth = await fetch(`${BASE}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  })
  if (!auth.ok) throw new Error(`auth superusera: ${auth.status}`)
  const { token } = await auth.json()
  const schemaRes = await fetch(`${BASE}/api/collections?perPage=200`, {
    headers: { Authorization: token },
  })
  if (!schemaRes.ok) throw new Error(`GET /api/collections: ${schemaRes.status}`)
  const actual = normalize((await schemaRes.json()).items ?? [])
  const count = Object.keys(actual.collections).length
  console.log(`   kolekcji naszych: ${count}`)

  // Asercje strukturalne (B-13 krok 3).
  const errors = []
  const expectedDoc = JSON.parse(readFileSync(EXPECTED_PATH, 'utf8'))
  const expectedCount = Object.keys(expectedDoc.collections).length
  if (count !== expectedCount) errors.push(`liczba kolekcji: ${count}, oczekiwano ${expectedCount}`)
  const parts = actual.collections.participants
  if (parts && !Object.values(parts.fields).length) errors.push('participants bez pól')
  if (parts && parts.fields.pilgrimage === undefined) errors.push('participants bez pola pilgrimage')
  for (const [name, c] of Object.entries(actual.collections)) {
    if ('pilgrimage' in c.fields && !c.indexes.some((i) => i.includes('pilgrimage'))) {
      errors.push(`${name}: pole pilgrimage bez indeksu`)
    }
  }
  const personal = ['participants', 'users', 'favorites', 'user_points', 'access_logs', 'email_messages']
  for (const n of personal) {
    const c = actual.collections[n]
    if (!c) continue
    for (const r of ['listRule', 'viewRule', 'updateRule', 'deleteRule']) {
      if (c[r] === '') errors.push(`${n}.${r} jest otwarte ("") na danych osobowych`)
    }
  }

  console.log('4/4 porównanie z expected-schema.json...')
  if (UPDATE) {
    const expected = JSON.parse(readFileSync(EXPECTED_PATH, 'utf8'))
    for (const d of diffSchemas(expected, actual)) console.log(`   ${d}`)
    writeFileSync(EXPECTED_PATH, JSON.stringify(actual, null, 2) + '\n')
    console.log(`   zapisano ${EXPECTED_PATH}`)
  } else {
    const expected = JSON.parse(readFileSync(EXPECTED_PATH, 'utf8'))
    const diffs = diffSchemas(expected, actual)
    for (const d of diffs) console.log(`   ${d}`)
    console.log(`   kolekcje: ${count}, różnice: ${diffs.length}`)
    if (diffs.length > 0) errors.push(`${diffs.length} różnic schematu`)
  }
  if (errors.length > 0) {
    console.error('CZERWONE:')
    for (const e of errors) console.error(` - ${e}`)
    process.exitCode = 1
  } else {
    console.log(`ZIELONE: ${count} kolekcji, 0 różnic.`)
  }
} catch (e) {
  console.error(`BŁĄD BRAMKI: ${e.message}`)
  process.exitCode = 1
} finally {
  if (server && server.exitCode === null) {
    server.kill()
    await new Promise((r) => setTimeout(r, 1000))
    try {
      server.kill('SIGKILL')
    } catch {
      /* już ubity */
    }
  }
  rmSync(dataDir, { recursive: true, force: true })
}

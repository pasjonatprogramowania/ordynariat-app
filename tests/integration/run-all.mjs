// Uruchamia cały zestaw integracyjny na izolowanych, świeżych PocketBase (T-02).
// Serwer stoi na 8091 (port izolowany od dev/Docker) na katalogu w temp OS.
// Dzieci dostają PB_TEST_URL, więc żaden test nie dotknie danych deweloperskich.
// Opcjonalny sharding w CI: `INTEGRATION_SHARD=i/N` (np. 1/4..4/4).
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ensureTestServer } from './_server.mjs'

/** Pliki DR nie używają PocketBase — uruchamiane osobno w kroku `Testy DR`. */
const DR_FILES = new Set([
  'tests/integration/backup.test.mjs',
  'tests/integration/backup-encryption.test.mjs',
  'tests/integration/monitoring.test.mjs',
])

const collectTestFiles = (dir, acc = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectTestFiles(full, acc)
    else if (entry.name.endsWith('.test.mjs')) {
      const rel = relative(process.cwd(), full).replaceAll('\\', '/')
      if (!DR_FILES.has(rel)) acc.push(rel)
    }
  }
  return acc.sort()
}

const parseShard = (raw) => {
  if (!raw) return null
  const match = /^(\d+)\/(\d+)$/.exec(String(raw).trim())
  if (!match) throw new Error(`Nieprawidłowy INTEGRATION_SHARD: ${raw} (oczekiwano i/N)`)
  const index = Number(match[1])
  const total = Number(match[2])
  if (total < 1 || index < 1 || index > total) {
    throw new Error(`Nieprawidłowy zakres INTEGRATION_SHARD: ${raw} (1 <= i <= N)`)
  }
  return { index, total }
}

const shard = parseShard(process.env.INTEGRATION_SHARD)
const allFiles = collectTestFiles('tests/integration')
const selectedFiles = shard ? allFiles.filter((_, idx) => idx % shard.total === shard.index - 1) : allFiles
const runVitest = !shard || shard.index === shard.total

let server = await ensureTestServer({ port: 8091, env: { TZ: 'UTC' } })
const env = {
  ...process.env,
  PB_TEST_URL: server.base,
  PB_ADMIN_EMAIL: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
  PB_ADMIN_PASSWORD: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
}

const run = (command, args) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: 'inherit',
      env,
      shell: process.platform === 'win32',
    })
    child.on('exit', (code) => resolve(code ?? 1))
  })

try {
  // Pliki seryjnie w obrębie sharda: PocketBase limituje auth per IP, a testy dzielą jeden serwer.
  if (shard) {
    console.log(
      `Shard integracyjny ${shard.index}/${shard.total}: ${selectedFiles.length}/${allFiles.length} plików (vitest: ${runVitest})`,
    )
  }
  const unit =
    selectedFiles.length > 0 ? await run('node', ['--test', '--test-concurrency=1', ...selectedFiles]) : 0
  if (unit !== 0) {
    process.exitCode = unit
  } else if (runVitest) {
    await server.cleanup()
    // Po setkach żądań auth Vitest dostaje świeżą bazę i superusera. Bypass
    // limitu IP działa wyłącznie z APP_ENV=test (settings.pb.js, S-12).
    server = await ensureTestServer({ port: 8091, env: { TZ: 'UTC', PB_RATE_LIMITS_DISABLED: '1' } })
    process.exitCode = await run('npx', ['vitest', 'run', '--config', 'vitest.integration.config.ts'])
  }
} finally {
  await server.cleanup()
}

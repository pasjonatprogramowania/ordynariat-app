// Uruchamia cały zestaw integracyjny na izolowanych, świeżych PocketBase (T-02).
// Serwer stoi na 8091 (port izolowany od dev/Docker) na katalogu w temp OS.
// Dzieci dostają PB_TEST_URL, więc żaden test nie dotknie danych deweloperskich.
import { spawn } from 'node:child_process'
import { ensureTestServer } from './_server.mjs'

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
  // Pliki seryjnie: PocketBase limituje auth per IP, a testy dzielą jeden serwer.
  const unit = await run('node', ['--test', '--test-concurrency=1', 'tests/integration/**/*.test.mjs'])
  if (unit !== 0) {
    process.exitCode = unit
  } else {
    await server.cleanup()
    // Po setkach żądań auth Vitest dostaje świeżą bazę i superusera. Bypass
    // limitu IP działa wyłącznie z APP_ENV=test (settings.pb.js, S-12).
    server = await ensureTestServer({ port: 8091, env: { TZ: 'UTC', PB_RATE_LIMITS_DISABLED: '1' } })
    process.exitCode = await run('npx', ['vitest', 'run', '--config', 'vitest.integration.config.ts'])
  }
} finally {
  await server.cleanup()
}

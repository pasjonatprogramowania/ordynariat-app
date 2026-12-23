// Boot serwera PocketBase do testów hooków (B-07..B-11).
// Jeśli pod PB_TEST_URL stoi już serwer — używa go (jak reszta testów).
// W przeciwnym razie stawia własny na czystym katalogu w temp OS:
// migracje + superuser + serve z hookami z apps/api/hooks.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIGRATIONS_DIR = join(ROOT, 'apps', 'api', 'migrations')
const HOOKS_DIR = join(ROOT, 'apps', 'api', 'hooks')
// Windows + PocketBase nie potrafi otworzyć bazy w katalogu z `os.tmpdir()`
// (SQLITE_CANTOPEN). Katalog roboczy repo jest ignorowany przez git i działa
// na wszystkich platformach.
const TEMP_ROOT = join(ROOT, '.tmp-tests')
export const PB_BIN =
  process.env.PB_BIN || join(ROOT, process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase')

export async function serverUp(base) {
  try {
    const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) })
    return r.status === 200
  } catch {
    return false
  }
}

// `migrate up` w trybie dev PocketBase wypisuje ~1 MB (tryb dev włącza się sam, gdy binarka
// leży w os.TempDir), a domyślny maxBuffer spawnSync to 1 MiB (ENOBUFS, #502/#504).
// Wywołania niżej mają jawne --dev=false; limit zostaje jako zabezpieczenie (jak w check-migrations).
const PB_MAX_OUTPUT_BYTES = 64 * 1024 * 1024

export function sh(bin, args, extraEnv) {
  const r = spawnSync(bin, args, {
    encoding: 'utf8',
    maxBuffer: PB_MAX_OUTPUT_BYTES,
    env: { ...process.env, ...extraEnv },
  })
  if (r.status !== 0) throw new Error(`${bin} ${args.join(' ')}\n${r.stdout}\n${r.stderr}`)
  return r.stdout
}

export async function ensureTestServer({ port = 8091, env = {}, hooksDir = HOOKS_DIR } = {}) {
  const dedicated = Object.keys(env).length > 0 || hooksDir !== HOOKS_DIR
  // Jawny env (SMTP, limity) albo własny katalog hooków wymaga DEDYKOWANEGO serwera:
  // współdzielony mógł wystartować z innymi zmiennymi/kolejnością hooków.
  // Bez tego używamy PB_TEST_URL/portu.
  const base = dedicated ? `http://127.0.0.1:${port}` : process.env.PB_TEST_URL || `http://127.0.0.1:${port}`
  if (!dedicated && (await serverUp(base))) return { base, dataDir: null, cleanup: () => {} }
  mkdirSync(TEMP_ROOT, { recursive: true })
  const data = mkdtempSync(join(TEMP_ROOT, 'ordynariat-hooks-'))
  sh(PB_BIN, ['migrate', 'up', '--dev=false', `--dir=${data}`, `--migrationsDir=${MIGRATIONS_DIR}`], env)
  sh(
    PB_BIN,
    [
      'superuser',
      'upsert',
      '--dev=false',
      process.env.PB_ADMIN_EMAIL || 'admin@example.com',
      process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
      `--dir=${data}`,
    ],
    env,
  )
  const logFile = process.env.PB_TEST_LOG
  const stdio = logFile ? ['ignore', openSync(logFile, 'a'), openSync(logFile, 'a')] : 'ignore'
  let currentHooksDir = hooksDir
  const serve = () =>
    spawn(
      PB_BIN,
      [
        'serve',
        // Bez dev-logów PB: w trybie dev PocketBase drukuje treść maila z kodem OTP.
        '--dev=false',
        // Test zmieniający kolekcję przez API nie może dopisać migracji do repo (#703).
        '--automigrate=false',
        `--http=127.0.0.1:${port}`,
        `--dir=${data}`,
        `--migrationsDir=${MIGRATIONS_DIR}`,
        `--hooksDir=${currentHooksDir}`,
      ],
      // Testowe endpointy OTP są domyślnie włączone w środowisku testowym;
      // testy negatywne nadpisują APP_ENV albo flagę jawnie (S-01).
      { env: { ...process.env, APP_ENV: 'test', OTP_TEST_ENDPOINT_ENABLED: 'true', ...env }, stdio },
    )
  const waitHealthy = async (child) => {
    const deadline = Date.now() + 60000
    while (!(await serverUp(base))) {
      if (child.exitCode !== null) throw new Error('serwer PB zakończył się przedwcześnie')
      if (Date.now() > deadline) throw new Error('timeout oczekiwania na serwer PB')
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  let proc = serve()
  await waitHealthy(proc)
  const stopProc = () =>
    new Promise((resolve) => {
      if (proc.exitCode !== null) return resolve()
      proc.once('exit', resolve)
      try {
        proc.kill()
      } catch {
        resolve()
      }
      setTimeout(resolve, 5000)
    })
  const restart = async (nextHooksDir) => {
    if (nextHooksDir) currentHooksDir = nextHooksDir
    await stopProc()
    proc = serve()
    await waitHealthy(proc)
  }
  const cleanup = async () => {
    // Czekamy na zwolnienie portu — kolejny plik testowy często używa tego
    // samego numeru, a PB nie wstanie na porcie w stanie zamykania.
    await stopProc()
    try {
      rmSync(data, { recursive: true, force: true })
    } catch {
      // katalog już usunięty (np. równoległy cleanup)
    }
  }
  process.on('exit', cleanup)
  return { base, dataDir: data, cleanup, restart }
}

// Uruchamianie skryptów bash w testach integracyjnych.
// Linux/CI: natywny bash. Windows: WSL (skrypty docelowo działają na Linuksie).
// Ścieżki Windows są tłumaczone na /mnt/<dysk>/..., bo WSL nie rozumie C:\...
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const IS_WIN = process.platform === 'win32'
const WSL = 'C:\\Windows\\System32\\wsl.exe'

export function bashRunner() {
  if (!IS_WIN) return { command: 'bash', prefix: [] }
  return existsSync(WSL) ? { command: WSL, prefix: ['-e'] } : null
}

export function toBashPath(value) {
  const text = String(value)
  if (!IS_WIN) return text
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(text)
  if (!m) return text
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

// Windows nie przekazuje dowolnych zmiennych środowiskowych do WSL.
// `wsl -e env KEY=VALUE ...` ustawia je wewnątrz Linuksa bez WSLENV.
// `-l` dodaje ~/.local/bin, gdzie testy backupu mają sqlite3/age.
// `exec "$@"` zastępuje login shell skryptem — inaczej ~/.bash_logout
// (clear_console) nadpisuje kod wyjścia skryptu.
function wslEnv(env) {
  return ['env', ...Object.entries(env).map(([key, value]) => `${key}=${value}`)]
}

export function bashHas(tool) {
  const runner = bashRunner()
  if (!runner) return false
  const args = IS_WIN
    ? [...runner.prefix, ...wslEnv({}), 'bash', '-lc', `command -v ${tool}`]
    : ['-lc', `command -v ${tool}`]
  const r = spawnSync(runner.command, args, { encoding: 'utf8', timeout: 30000 })
  return r.status === 0 && r.stdout.trim().length > 0
}

// Argumenty przekazuj rozdzielnie (--dest, <ścieżka>), nie jako --dest=C:\...
export function runBash(script, args = [], { env = {}, timeout = 180000 } = {}) {
  const runner = bashRunner()
  if (!runner) throw new Error('Brak bash: zainstaluj WSL (Windows) albo bash (CI).')
  const mapped = args.map((arg) => toBashPath(arg))
  const invocation = IS_WIN
    ? [...runner.prefix, ...wslEnv(env), 'bash', '-lc', 'exec "$@"', 'bash', toBashPath(script), ...mapped]
    : [toBashPath(script), ...mapped]
  const r = spawnSync(runner.command, invocation, {
    encoding: 'utf8',
    timeout,
    env: IS_WIN ? process.env : { ...process.env, ...env },
  })
  if (r.error) throw r.error
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }
}

export function runBashCommand(command, { env = {}, timeout = 180000 } = {}) {
  const runner = bashRunner()
  if (!runner) throw new Error('Brak bash: zainstaluj WSL (Windows) albo bash (CI).')
  const invocation = IS_WIN
    ? [...runner.prefix, ...wslEnv(env), 'bash', '-lc', 'exec bash -c "$1"', 'bash', command]
    : ['-lc', command]
  const r = spawnSync(runner.command, invocation, {
    encoding: 'utf8',
    timeout,
    env: IS_WIN ? process.env : { ...process.env, ...env },
  })
  if (r.error) throw r.error
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

// WSL nie dziedziczy zmiennych PATH z Windows w użyteczny sposób - ścieżki
// w env trzeba podawać w postaci linuksowej (toBashPath).
export function bashEnv(entries) {
  return Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, toBashPath(v)]))
}

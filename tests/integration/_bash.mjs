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
  return existsSync(WSL) ? { command: WSL, prefix: ['-e', 'bash'] } : null
}

export function toBashPath(value) {
  const text = String(value)
  if (!IS_WIN) return text
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(text)
  if (!m) return text
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

export function bashHas(tool) {
  const runner = bashRunner()
  if (!runner) return false
  const r = spawnSync(runner.command, [...runner.prefix, '-lc', `command -v ${tool}`], {
    encoding: 'utf8',
    timeout: 30000,
  })
  return r.status === 0 && r.stdout.trim().length > 0
}

// Argumenty przekazuj rozdzielnie (--dest, <ścieżka>), nie jako --dest=C:\...
export function runBash(script, args = [], { env = {}, timeout = 180000 } = {}) {
  const runner = bashRunner()
  if (!runner) throw new Error('Brak bash: zainstaluj WSL (Windows) albo bash (CI).')
  const mapped = args.map((arg) => toBashPath(arg))
  const r = spawnSync(runner.command, [...runner.prefix, toBashPath(script), ...mapped], {
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...env },
  })
  if (r.error) throw r.error
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }
}

export function runBashCommand(command, { env = {}, timeout = 180000 } = {}) {
  const runner = bashRunner()
  if (!runner) throw new Error('Brak bash: zainstaluj WSL (Windows) albo bash (CI).')
  const r = spawnSync(runner.command, [...runner.prefix, '-lc', command], {
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...env },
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

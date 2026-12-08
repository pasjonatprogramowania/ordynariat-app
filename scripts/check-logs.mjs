#!/usr/bin/env node
// R-05: bramka logów - zakaz danych osobowych, kodów OTP i bezpośredniego console
// poza jawnie dozwolonymi plikami (logger, hooki, skrypty CLI, testy).
// Uruchomienie: node scripts/check-logs.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-mobile',
  'coverage',
  '.git',
  'legacy',
  'docs',
  'pb_data',
  '.vite-tmp',
  '.tmp-tests',
  '.serena',
  '.worktree',
  '.worktrees',
  // Zawiera natywne worktree Claude Code (.claude/worktrees) z kodem innych gałęzi.
  '.claude',
  'src-cordova',
])

const CONSOLE_ALLOWED = [
  /^packages\/shared\/src\/logging\//,
  /^scripts\//,
  /^tests\//,
  /^apps\/api\/hooks\//,
  /^apps\/api\/seed\//,
  /^apps\/api\/content\//,
  /^apps\/push-worker\//,
  /^apps\/web\/scripts\//,
  /^apps\/admin\/scripts\//,
  /^infra\/scripts\//,
]

const SOURCE_EXT = /\.(?:js|mjs|cjs|ts|mts|vue)$/

// Pliki `protected` PocketBase wymagają tokenu w query stringu, bo <img>/<iframe>
// nie wyślą nagłówka Authorization. Świadomy wyjątek R-05/R-07 tylko tutaj —
// każdy inny plik z tokenem w query stringu nadal failuje bramkę.
const TOKEN_QUERY_ALLOWED = [
  /^packages\/api-client\/src\/client\.ts$/,
  // Worker pobiera chroniony oryginał przez fetch, ale PocketBase wymaga tokenu
  // pliku w query; URL nie trafia do logów (błędy podają tylko status). ADR-0069.
  /^apps\/media-worker\/src\/worker\.mjs$/,
]

const normalize = (path) => path.replace(/\\/g, '/')

const consoleAllowed = (path) => CONSOLE_ALLOWED.some((pattern) => pattern.test(normalize(path)))
const tokenQueryAllowed = (path) => TOKEN_QUERY_ALLOWED.some((pattern) => pattern.test(normalize(path)))

export function scanLogs(files) {
  const violations = []
  for (const file of files) {
    const path = normalize(file.path)
    if (!SOURCE_EXT.test(path)) continue
    // Pliki testowe zawierają celowe ładunki i dane fikcyjne - nie są logami produkcji.
    if (/\.(?:test|spec)\.[cm]?[jt]s$/.test(path)) continue
    const lines = String(file.content).split(/\r?\n/)
    const allowConsole = consoleAllowed(path)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const at = `${path}:${index + 1}`
      const masked = /maskEmail\s*\(|redact\s*\(/.test(line)
      if (/\bconsole\.(?:log|debug|info|warn|error)\s*\(/.test(line) && !allowConsole) {
        violations.push(`${at}: bezpośrednie console poza loggerem`)
      }
      if (
        !masked &&
        /\bconsole\.(?:log|debug|info|warn|error)\s*\([^)]*\b(?:email|phone|participant|pesel|health_notes)\b/i.test(
          line,
        )
      ) {
        violations.push(`${at}: console z danymi osobowymi`)
      }
      if (/\bconsole\.(?:log|debug|info|warn|error)\s*\([^)]*\b(?:otp|otpId|code)\b[^)]*\d{6}/i.test(line)) {
        violations.push(`${at}: console z kodem OTP`)
      }
      if (/(?:otp|otpId|code)\s*[:=]\s*['"]?\d{6}/i.test(line)) {
        violations.push(`${at}: literał 6-cyfrowego kodu w kodzie`)
      }
      if (/[?&]token=/.test(line) && !tokenQueryAllowed(path)) {
        violations.push(`${at}: token w parametrze zapytania`)
      }
    }
  }
  return violations
}

function walk(directory, out = []) {
  for (const name of readdirSync(directory)) {
    if (EXCLUDED_DIRS.has(name)) continue
    const full = join(directory, name)
    const stats = statSync(full)
    if (stats.isDirectory()) walk(full, out)
    else if (SOURCE_EXT.test(full)) out.push(full)
  }
  return out
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = walk(ROOT).map((path) => ({
    path: relative(ROOT, path),
    content: readFileSync(path, 'utf8'),
  }))
  const violations = scanLogs(files)
  for (const violation of violations) console.error(`docs: ${violation}`)
  if (violations.length > 0) process.exit(1)
  console.log(`OK: przejrzano ${files.length} plików, 0 naruszeń logowania`)
}

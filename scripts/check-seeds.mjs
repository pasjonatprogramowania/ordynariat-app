#!/usr/bin/env node
// Skan danych osobowych i sekretów w seedach, fiksturach i dokumentacji
// (T-14, AGENTS.md §5, ADR-0010 pkt 1). Sekret w historii gita jest sekretem
// spalonym, więc ten skrypt działa też w pre-commit i w CI (exit 1 = trafienie).
//
// Użycie: node scripts/check-seeds.mjs [--json] [--root <katalog>]
// Eksport: checkSeeds(rootDir) → Finding[] (używa tests/unit/security/*.spec.ts).
//
// Skanowane: apps/api/seed/**, tests/fixtures/**, tests/factories/**,
// tests/e2e/**, docs/**/*.md, apps/*/src/locales/*.json.
// Wzorce: PESEL (11 cyfr + suma kontrolna, nie same „11 cyfr"), e-mail poza
// domenami z configu, telefon +48 poza zakresem 500-599, adres poza
// „ul. Przykładowa", sekrety (prefiksy kluczy, BEGIN PRIVATE KEY, długie
// wartości przy password/token/secret/api_key). Trafienia są MASKOWANE
// (pierwsze 3 znaki + `***`) — pełne wartości nie trafiają do logów CI.
// Wyjątki wyłącznie w scripts/check-seeds.config.json.
//
// Ograniczenia (świadome): PESEL wykrywany tylko zapisany ciągiem (bez spacji);
// sekret bez charakterystycznego prefiksu może przejść — skan nie zastępuje
// przeglądu kodu. Tylko stdlib Node.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

const SCAN_SUBTREES = ['apps/api/seed', 'tests/fixtures', 'tests/factories', 'tests/e2e', 'docs']

const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', 'pb_data'])
const SKIP_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svg',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.mp4',
  '.pdf',
  '.zip',
])

const PRIVATE_KEY_MARKER = `-----BEGIN [A-Z ]*${'PRIVATE KEY'}-----`

function loadConfig() {
  const defaults = {
    allowedDomains: ['example.com', 'example.org', 'example.net'],
    allowedLiterals: [],
    allowedPhonePatterns: [],
  }
  try {
    const raw = JSON.parse(readFileSync(join(SCRIPT_DIR, 'check-seeds.config.json'), 'utf8'))
    return { ...defaults, ...raw }
  } catch {
    return defaults
  }
}

/** Suma kontrolna PESEL: wagi 1,3,7,9,1,3,7,9,1,3; cyfra kontrolna = (10 - sum%10)%10. */
export function isValidPesel(digits) {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]
  let sum = 0
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * weights[i]
  return (10 - (sum % 10)) % 10 === Number(digits[10])
}

const mask = (value) => `${String(value).slice(0, 3)}***`

function isLiteralAllowed(value, rel, config) {
  return (config.allowedLiterals || []).some(
    (entry) => entry.value === value && (!entry.scope || rel.startsWith(entry.scope)),
  )
}

function checkLine(line, rel, config) {
  const findings = []
  const push = (lineNo, kind, value) => {
    if (!isLiteralAllowed(value, rel, config))
      findings.push({ file: rel, line: lineNo, kind, maskedValue: mask(value) })
  }

  // E-maile poza dozwolonymi domenami (domeny z configu, case-insensitive).
  const emailRe = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g
  let m
  while ((m = emailRe.exec(line)) !== null) {
    const domain = m[1].toLowerCase()
    if (!(config.allowedDomains || []).map((d) => String(d).toLowerCase()).includes(domain)) {
      push(0, 'email', m[0])
    }
  }

  // PESEL: 11 cyfr z poprawną sumą kontrolną (ciągi identycznych cyfr to placeholdery).
  const peselRe = /(?<!\d)(\d{11})(?!\d)/g
  while ((m = peselRe.exec(line)) !== null) {
    if (isValidPesel(m[1])) push(0, 'pesel', m[1])
  }

  // Telefony +48 z 9 cyframi poza zakresem fikstur 500-599 (i poza placeholderami z configu).
  const phoneRe = /\+48(?:[\s-]*\d){9}(?!\d)/g
  while ((m = phoneRe.exec(line)) !== null) {
    const digits = m[0].replace(/\D/g, '')
    const prefix = digits.slice(2, 5)
    const inFixtureRange = prefix >= '500' && prefix <= '599'
    const placeholder = (config.allowedPhonePatterns || []).some((p) => new RegExp(p).test(m[0]))
    if (!inFixtureRange && !placeholder) push(0, 'phone', m[0])
  }

  // Adresy zamieszkania (ulica + numer) poza „ul. Przykładowa".
  const addressRe = /\b(ul\.|ulica|al\.|aleja)\s+[^\s,;]{2,}\s+\d/i
  const addressHit = addressRe.exec(line)
  if (addressHit && !/przykładow[ay]/i.test(line)) push(0, 'address', addressHit[0])

  // Sekrety: same charakterystyczne prefiksy nie wystarczą — wymagany ładunek.
  const secretPatterns = [
    /sk-[A-Za-z0-9]{20,}/,
    /pk_(live|test)_[A-Za-z0-9]{10,}/,
    /ghp_[A-Za-z0-9]{36}/,
    /github_pat_[A-Za-z0-9]{22,}/,
    /xox[baprs]-[A-Za-z0-9-]{10,}/,
    /AKIA[0-9A-Z]{16}/,
    new RegExp(PRIVATE_KEY_MARKER),
  ]
  for (const re of secretPatterns) {
    const hit = re.exec(line)
    if (hit) push(0, 'secret', hit[0])
  }
  // Długie wartości (32+ znaków base64/hex) przy nazwach sekretów.
  const kvRe = /(password|token|secret|api_key)\s*[:=]\s*['"]?[A-Za-z0-9+/=_-]{32,}['"]?/i
  const kvHit = kvRe.exec(line)
  if (kvHit) push(0, 'secret', kvHit[0].slice(0, 48))

  return findings
}

function* walkFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (!SKIP_DIRS.has(entry)) yield* walkFiles(full)
    } else if (![...SKIP_EXTENSIONS].some((ext) => entry.toLowerCase().endsWith(ext))) {
      yield full
    }
  }
}

function localeDirs(rootDir) {
  const appsDir = join(rootDir, 'apps')
  if (!existsSync(appsDir)) return []
  return readdirSync(appsDir)
    .map((app) => join(appsDir, app, 'src', 'locales'))
    .filter((dir) => existsSync(dir) && statSync(dir).isDirectory())
}

/**
 * Skanuje repozytorium pod kątem danych osobowych i sekretów.
 *
 * @param rootDir katalog główny repozytorium
 * @returns trafienia posortowane po pliku i linii
 */
export async function checkSeeds(rootDir) {
  const config = loadConfig()
  const findings = []
  const roots = [...SCAN_SUBTREES.map((sub) => join(rootDir, sub)), ...localeDirs(rootDir)]
  for (const root of roots) {
    if (!existsSync(root)) continue
    // Scope T-14: w docs/ skanujemy wyłącznie Markdown (docs/**/*.md).
    const onlyMarkdown = relative(rootDir, root).split(sep).join('/').startsWith('docs')
    if (statSync(root).isFile()) {
      scanFile(root, rootDir, config, findings)
    } else {
      for (const file of walkFiles(root)) {
        if (onlyMarkdown && !file.toLowerCase().endsWith('.md')) continue
        scanFile(file, rootDir, config, findings)
      }
    }
  }
  findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))
  return findings
}

function scanFile(file, rootDir, config, findings) {
  let content
  try {
    content = readFileSync(file, 'utf8')
  } catch {
    return
  }
  if (content.includes('\0')) return
  const rel = relative(rootDir, file).split(sep).join('/')
  content.split('\n').forEach((line, index) => {
    for (const finding of checkLine(line, rel, config)) {
      finding.line = index + 1
      findings.push(finding)
    }
  })
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const args = process.argv.slice(2)
  const rootIndex = args.indexOf('--root')
  const rootDir = rootIndex >= 0 && args[rootIndex + 1] ? args[rootIndex + 1] : join(SCRIPT_DIR, '..')
  const asJson = args.includes('--json')
  checkSeeds(rootDir).then((findings) => {
    if (asJson) {
      console.log(JSON.stringify(findings, null, 2))
    } else if (findings.length === 0) {
      console.log('OK: 0 findings — brak danych osobowych i sekretów w skanowanych plikach.')
    } else {
      console.log(`FAIL: ${findings.length} finding(s):`)
      for (const finding of findings) {
        console.log(`- ${finding.file}:${finding.line} [${finding.kind}] ${finding.maskedValue}`)
      }
    }
    process.exit(findings.length === 0 ? 0 : 1)
  })
}

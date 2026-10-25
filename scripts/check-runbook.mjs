// Kontrola kompletności i świeżości runbooka operacyjnego (N-06).
// Zero zależności: tylko node:fs i node:path.
// Uruchomienie: node scripts/check-runbook.mjs [--file <plik>] [--root <katalog>]
// Kod wyjścia: 1 przy naruszeniu (a)-(c), 0 przy samych ostrzeżeniach (d).
// Eksport checkRunbook({file, root}) do testów jednostkowych.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FILE = join(ROOT, 'docs', 'architecture', 'operacje.md')

// Sekcje czysto opisowe bez procedury wykonywalnej — zwolnione z obowiązku
// znacznika weryfikacji. Uzasadnienie: "Porty i adresy" to statyczna tabela
// adresów i portów; nie ma tam kroków do wykonania ani wyniku do potwierdzenia,
// więc data weryfikacji nie miałaby co potwierdzać.
export const EXEMPT_SECTIONS = ['Porty i adresy']

const VERIFY_RE = /^>\s*Zweryfikowano:\s*(\d{4}-\d{2}-\d{2})\s*·\s*([0-9a-f]+)\s*·\s*(.+?)\s*$/
const STALE_DAYS = 365

function parseArgs(argv) {
  let file = DEFAULT_FILE
  let root = ROOT
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--file') file = resolve(argv[++i])
    else if (argv[i] === '--root') root = resolve(argv[++i])
  }
  return { file, root }
}

// Sekcje `##` (poziom 2) poza blokami kodu.
export function listSections(markdown) {
  const sections = []
  let inFence = false
  const lines = markdown.split('\n')
  let current = null
  lines.forEach((line, idx) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    const match = /^##\s+(.+?)\s*$/.exec(line)
    if (match) {
      if (current) current.end = idx
      current = { title: match[1], headingLine: idx + 1, body: [] }
      sections.push(current)
    } else if (current) {
      current.body.push({ text: line, line: idx + 1 })
    }
  })
  return sections
}

function isExempt(title) {
  return EXEMPT_SECTIONS.some((ex) => title.includes(ex))
}

function checkVerifyMarker(section, errors, warnings) {
  const first = section.body.find((l) => l.text.trim().length > 0)
  if (!first || !VERIFY_RE.test(first.text.trim())) {
    errors.push(`${section.title}: brak znacznika weryfikacji`)
    return
  }
  const date = first.text.trim().match(VERIFY_RE)[1]
  const ageDays = (Date.now() - new Date(`${date}T00:00:00Z`).getTime()) / 86400000
  if (ageDays > STALE_DAYS) {
    warnings.push(`${section.title}: znacznik weryfikacji starszy niż 12 miesięcy (${date})`)
  }
}

function splitRow(line) {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map((c) => c.trim())
}

function isSeparatorRow(cells) {
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c))
}

function checkMonitoringAlerts(section, errors) {
  const tableLines = section.body.map((l) => l.text).filter((l) => l.trim().startsWith('|'))
  if (tableLines.length === 0) return
  const header = splitRow(tableLines[0])
  const idx = header.findIndex((h) => /dbiorc/i.test(h))
  if (idx === -1) {
    errors.push(`${section.title}: tabela alertów nie ma kolumny odbiorcy`)
    return
  }
  for (const line of tableLines.slice(1)) {
    const cells = splitRow(line)
    if (isSeparatorRow(cells)) continue
    const recipient = (cells[idx] ?? '').trim()
    const alertName = (cells[0] ?? '').trim() || line.trim()
    if (recipient === '' || ['—', '–', '-', 'brak'].includes(recipient.toLowerCase())) {
      errors.push(`${section.title}: alert bez odbiorcy (${alertName})`)
    }
  }
}

function checkScriptRefs(markdown, root, errors) {
  const lines = markdown.split('\n')
  lines.forEach((line, i) => {
    if (!line.includes('infra/scripts/')) return
    if (line.includes('[PLANOWANE')) return
    const m = line.match(/infra\/scripts\/([A-Za-z0-9_.-]+)/)
    const name = m ? m[1] : 'nieznany'
    if (!existsSync(join(root, 'infra', 'scripts', name))) {
      errors.push(
        `linia ${i + 1}: odwołanie do nieistniejącego skryptu infra/scripts/${name} bez oznaczenia [PLANOWANE]`,
      )
    }
  })
}

export function checkRunbook({ file = DEFAULT_FILE, root = ROOT } = {}) {
  const markdown = readFileSync(file, 'utf8')
  const errors = []
  const warnings = []
  const sections = listSections(markdown)
  const procedures = sections.filter((s) => !isExempt(s.title))

  for (const section of procedures) {
    checkVerifyMarker(section, errors, warnings)
  }

  const monitoring = sections.find((s) => /monitor/i.test(s.title))
  if (monitoring) checkMonitoringAlerts(monitoring, errors)

  checkScriptRefs(markdown, root, errors)

  return { errors, warnings, procedureCount: procedures.length, sectionCount: sections.length }
}

function main() {
  const { file, root } = parseArgs(process.argv.slice(2))
  let result
  try {
    result = checkRunbook({ file, root })
  } catch (e) {
    console.error(`BŁĄD: ${e.message}`)
    process.exit(1)
  }
  for (const w of result.warnings) console.log(`OSTRZEŻENIE: ${w}`)
  for (const e of result.errors) console.error(`BŁĄD: ${e}`)
  console.log(`procedury: ${result.procedureCount}, ostrzeżenia: ${result.warnings.length}`)
  process.exit(result.errors.length > 0 ? 1 : 0)
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url)
if (isCli) main()

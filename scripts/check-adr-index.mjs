// Kontrola indeksu ADR (N-08). Zero zależności: tylko node:fs i node:path.
// Użycie: node scripts/check-adr-index.mjs [--root <katalog>]
// Kod 0 = brak naruszeń; kod 1 = co najmniej jedno naruszenie.
// Każde naruszenie wypisywane jest jako `<plik>: <problem>`.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = resolve(join(fileURLToPath(import.meta.url), '..', '..'))
export const ADR_DIR = join('docs', 'adr')
export const README_FILE = join(ADR_DIR, 'README.md')
export const TEMPLATE_FILE = '0000-szablon.md'
export const EPIKI_DIR = join('docs', 'backlog', 'epiki')

// Statusy dozwolone w kolumnie Status indeksu (szablon 0000 może mieć „—").
export const ALLOWED_STATUSES = ['Zatwierdzony', 'Odrzucony', 'Proponowany', '—']
export const REPLACED_PREFIX = 'Zastąpiony przez ADR-'
// Prefiksy identyfikatorów zadań backlogu (epiki E1–E9).
export const TASK_ID_PREFIXES = ['B', 'C', 'D', 'R', 'F', 'E3', 'P', 'T', 'N']
export const TASK_ID_RE = new RegExp(`\\b(${TASK_ID_PREFIXES.join('|')})-(\\d{2})\\b`, 'g')
export const ALTERNATIVES_RE = /^##\s+rozważone alternatywy\s*$/im
export const HEADER_DATE_RE = /^-\s*\*\*Data:\*\*\s*(\d{4}-\d{2}-\d{2})\s*$/m

function readText(file) {
  return readFileSync(file, 'utf8')
}

// Wiersze tabeli indeksu: | [NNNN](plik) | tytuł | status | data |
function parseIndexRows(readmeText) {
  const rows = []
  for (const line of readmeText.split('\n')) {
    const match = /^\|\s*\[(\d{4})\]\(([^)]+)\)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|$/.exec(
      line.trim(),
    )
    if (match) {
      rows.push({ number: match[1], file: match[2], title: match[3], status: match[4], date: match[5] })
    }
  }
  return rows
}

function isStatusAllowed(status) {
  if (ALLOWED_STATUSES.includes(status)) return true
  return /^Zastąpiony przez ADR-\d{4}$/.test(status)
}

// Zbiór ID zadań ze wszystkich epików (nagłówki `## X-NN — ...`).
export function collectEpikiIds(root) {
  const ids = new Set()
  let files = []
  try {
    files = readdirSync(join(root, EPIKI_DIR)).filter((f) => f.endsWith('.md'))
  } catch {
    return ids
  }
  for (const f of files) {
    const text = readText(join(root, EPIKI_DIR, f))
    for (const line of text.split('\n')) {
      const match = /^##\s+([A-Z]+\d*-\d+)\b/.exec(line)
      if (match) ids.add(match[1])
    }
  }
  return ids
}

function sectionLines(text, headingRe) {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => headingRe.test(l))
  if (start === -1) return null
  const out = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break
    out.push(lines[i])
  }
  return out
}

function tableDataRows(section) {
  // Pomija nagłówek tabeli i separator (| --- |).
  return section
    .filter((l) => l.trim().startsWith('|'))
    .filter((l) => !/^\|\s*-/.test(l.trim()) && !/\|\s*Nr\s*\|/.test(l) && !/\|\s*ADR\s*\|/.test(l))
}

export function checkAdrIndex({ root = ROOT } = {}) {
  const issues = []
  const adrDir = join(root, ADR_DIR)
  const readmePath = join(root, README_FILE)
  const readmeText = readText(readmePath)
  const rows = parseIndexRows(readmeText)

  // (a) pliki <-> wiersze indeksu.
  let adrFiles = []
  try {
    adrFiles = readdirSync(adrDir)
      .filter((f) => /^\d{4}-.*\.md$/.test(f) && f !== TEMPLATE_FILE)
      .sort()
  } catch {
    return { code: 1, issues: [`${ADR_DIR}: brak katalogu z ADR-ami`], adrCount: 0 }
  }
  const rowsByNumber = new Map()
  for (const row of rows) {
    if (!rowsByNumber.has(row.number)) rowsByNumber.set(row.number, [])
    rowsByNumber.get(row.number).push(row)
  }
  for (const f of adrFiles) {
    const number = f.slice(0, 4)
    if (!rowsByNumber.has(number)) {
      issues.push(`${ADR_DIR}/${f}: brak wiersza w indeksie`)
    }
  }
  const filesSet = new Set(adrFiles)
  for (const row of rows) {
    if (row.number === '0000') continue
    if (!filesSet.has(row.file)) {
      issues.push(`${README_FILE}: wiersz [${row.number}](${row.file}) wskazuje nieistniejący plik`)
    }
  }

  // (b) numeracja ciągła 0001..max, bez duplikatów.
  const numbers = rows
    .filter((r) => r.number !== '0000')
    .map((r) => r.number)
    .sort()
  const seen = new Set()
  for (const n of numbers) {
    if (seen.has(n)) issues.push(`${README_FILE}: zduplikowany numer ${n} w indeksie`)
    seen.add(n)
  }
  if (numbers.length > 0) {
    const max = Number(numbers[numbers.length - 1])
    for (let n = 1; n <= max; n += 1) {
      const key = String(n).padStart(4, '0')
      if (!seen.has(key)) issues.push(`${README_FILE}: luka w numeracji — brak ${key}`)
    }
  }
  const knownNumbers = new Set([...adrFiles.map((f) => f.slice(0, 4)), ...numbers, '0000'])

  // (c) status ze zbioru dozwolonych; (d) cel zastąpienia istnieje; (f) data zgodna z nagłówkiem.
  for (const row of rows) {
    if (row.number === '0000') continue
    if (!isStatusAllowed(row.status)) {
      issues.push(`${README_FILE}: wiersz ${row.number} ma status spoza zbioru: "${row.status}"`)
    }
    const replaced = new RegExp(`^${REPLACED_PREFIX}(\\d{4})$`).exec(row.status)
    if (replaced && !knownNumbers.has(replaced[1])) {
      issues.push(`${README_FILE}: wiersz ${row.number} wskazuje nieistniejący numer ADR-${replaced[1]}`)
    }
    if (filesSet.has(row.file)) {
      const header = readText(join(adrDir, row.file))
      const dateMatch = HEADER_DATE_RE.exec(header)
      if (!dateMatch) {
        issues.push(`${ADR_DIR}/${row.file}: brak daty w nagłówku (- **Data:** RRRR-MM-DD)`)
      } else if (row.date !== dateMatch[1]) {
        issues.push(
          `${ADR_DIR}/${row.file}: data w indeksie (${row.date || 'brak'}) niezgodna z nagłówkiem (${dateMatch[1]})`,
        )
      }
    }
  }

  // (e) każdy ADR poza szablonem ma sekcję „Rozważone alternatywy".
  for (const f of adrFiles) {
    const text = readText(join(adrDir, f))
    if (!ALTERNATIVES_RE.test(text)) {
      issues.push(`${ADR_DIR}/${f}: brak sekcji "Rozważone alternatywy"`)
    }
  }

  // (g) sekcja Errata: każdy wiersz wskazuje istniejące ID zadań (kolumna „aktualny stan").
  const errata = sectionLines(readmeText, /^##\s+.*[Ee]rrata/)
  if (!errata) {
    issues.push(`${README_FILE}: brak sekcji "Errata"`)
  } else {
    const epikiIds = collectEpikiIds(root)
    for (const line of tableDataRows(errata)) {
      const cells = line.split('|').map((c) => c.trim())
      // cells[0] i ostatni element są puste (linia zaczyna/kończy się na |).
      const current = cells[4] ?? ''
      const ids = [...current.matchAll(TASK_ID_RE)].map((m) => m[0])
      if (ids.length === 0) {
        issues.push(
          `${README_FILE}: wiersz erraty nie wskazuje identyfikatora zadania: ${line.trim().slice(0, 80)}`,
        )
        continue
      }
      for (const id of ids) {
        if (!epikiIds.has(id)) {
          issues.push(`${README_FILE}: errata wskazuje nieistniejące zadanie ${id}`)
        }
      }
    }
  }

  // (h) sekcja Kandydaci istnieje.
  if (!sectionLines(readmeText, /^##\s+.*[Kk]andydaci/)) {
    issues.push(`${README_FILE}: brak sekcji "Kandydaci na nowe ADR-y"`)
  }

  return { code: issues.length === 0 ? 0 : 1, issues, adrCount: adrFiles.length }
}

const isMain = process.argv[1] != null && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (isMain) {
  let root = ROOT
  const rootFlag = process.argv.indexOf('--root')
  if (rootFlag !== -1 && process.argv[rootFlag + 1]) root = resolve(process.argv[rootFlag + 1])
  const { code, issues, adrCount } = checkAdrIndex({ root })
  for (const issue of issues) console.log(issue)
  console.log(`ADR-ów: ${adrCount}, naruszeń: ${issues.length}`)
  process.exit(code)
}

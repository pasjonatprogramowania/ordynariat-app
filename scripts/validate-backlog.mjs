#!/usr/bin/env node
/**
 * Sprawdza strukturę backlogu, zanim zadania trafią na GitHuba.
 *
 * Wykrywa:
 *  - brak wymaganego nagłówka epiku albo sekcji "Podsumowanie zadań"
 *  - wiersze tabeli o złej liczbie kolumn
 *  - zadania bez sekcji "## <ID> — <tytuł>"
 *  - rozjazd między tabelą podsumowania a listą sekcji
 *  - brak obowiązkowych pól w zadaniu (Cel, Zależy od, Testy, Kryteria akceptacji, Dowód wykonania, ADR)
 *  - zależności do nieistniejących ID
 *  - zduplikowane ID
 *  - brak przypadku negatywnego w testach (heurystyka: brak słów "negatywn", "nie widzi", "odrzuc", "błąd", "429", "403")
 *  - placeholdery ("TBD", "TODO", "do uzupełnienia", "...")
 *
 * Użycie: node scripts/validate-backlog.mjs
 * Kod wyjścia: 0 = brak błędów, 1 = są błędy (blokuje CI i generowanie issues).
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const EPICS_DIR = join(ROOT, 'docs', 'backlog', 'epiki')

const REQUIRED_FIELDS = [
  ['**Cel:**', 'Cel'],
  ['**Zależy od:**', 'Zależy od'],
  ['**Testy (obowiązkowe):**', 'Testy (obowiązkowe)'],
  ['**Kryteria akceptacji:**', 'Kryteria akceptacji'],
  ['**Dowód wykonania', 'Dowód wykonania'],
  ['**ADR:**', 'ADR'],
]
const ID_RE = /^[A-Z]-?\d+[A-Za-z0-9-]*$/
const PLACEHOLDERS = [/\bTBD\b/, /\bTODO\b/, /do uzupełnienia/i, /uzupełnić później/i, /\.\.\.\s*$/m]
const NEGATIVE_HINTS = [
  /negatywn/i,
  /nie widzi/i,
  /odrzuc/i,
  /musi (zwrócić|przerwać|failować|odrzucić)/i,
  /\b(400|401|403|404|429|500)\b/,
  /brak uprawnie/i,
  /odmow/i,
]

if (!existsSync(EPICS_DIR)) {
  console.error('Brak katalogu docs/backlog/epiki/')
  process.exit(1)
}

const files = readdirSync(EPICS_DIR)
  .filter((f) => /^E\d+-.*\.md$/.test(f))
  .sort()
const errors = []
const warnings = []
const allTasks = []

for (const file of files) {
  const path = join(EPICS_DIR, file)
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')

  if (!/^#\s*E\d+\s*[—-]\s*.+$/m.test(text)) errors.push(`${file}: brak nagłówka "# E<n> — tytuł"`)
  if (!/^##\s*Podsumowanie zadań\s*$/m.test(text)) errors.push(`${file}: brak sekcji "## Podsumowanie zadań"`)
  for (const [needle, label] of [
    ['**Cel epiku:**', 'Cel epiku'],
    ['**Wartość dla użytkownika:**', 'Wartość dla użytkownika'],
    ['**Zależne epiki:**', 'Zależne epiki'],
    ['**Definicja ukończenia epiku (DoD):**', 'DoD'],
  ]) {
    if (!text.includes(needle)) errors.push(`${file}: brak pola "${label}" w nagłówku epiku`)
  }

  // wiersze tabel
  const lines = text.split(/\r?\n/)
  let inSummary = false
  const tableIds = []
  for (const [i, line] of lines.entries()) {
    if (/^##\s*Podsumowanie zadań/.test(line)) {
      inSummary = true
      continue
    }
    if (inSummary && /^##\s/.test(line)) inSummary = false
    if (!inSummary || !line.startsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim())
    if (cells.every((c) => /^-+$/.test(c) || c === '')) continue
    if (cells[0] === 'ID') continue
    if (cells.length !== 5) {
      errors.push(`${file}:${i + 1}: wiersz tabeli ma ${cells.length} kolumn, oczekiwano 5`)
      continue
    }
    if (!ID_RE.test(cells[0])) {
      errors.push(`${file}:${i + 1}: nieprawidłowe ID zadania "${cells[0]}"`)
      continue
    }
    if (!['S', 'M', 'L'].includes(cells[3]))
      errors.push(`${file}:${i + 1}: rozmiar "${cells[3]}" spoza S/M/L`)
    tableIds.push(cells[0])
  }
  if (!tableIds.length) errors.push(`${file}: tabela podsumowania nie zawiera żadnego zadania`)

  // sekcje zadań
  const marks = []
  const re = /^##\s+([A-Z]-?\d+[A-Za-z0-9-]*)\s*[—-]\s*(.+)$/gm
  let m
  while ((m = re.exec(text)) !== null)
    marks.push({ id: m[1].trim(), title: m[2].trim(), start: m.index, bodyStart: re.lastIndex })
  const sectionIds = marks.map((x) => x.id)
  for (const id of tableIds)
    if (!sectionIds.includes(id))
      errors.push(`${file}: zadanie ${id} jest w tabeli, ale nie ma sekcji "## ${id} — ..."`)
  for (const id of sectionIds)
    if (!tableIds.includes(id)) warnings.push(`${file}: sekcja ${id} nie występuje w tabeli podsumowania`)

  for (const [i, mark] of marks.entries()) {
    const end = i + 1 < marks.length ? marks[i + 1].start : text.length
    const body = text.slice(mark.bodyStart, end)
    for (const [needle, label] of REQUIRED_FIELDS) {
      if (!body.includes(needle)) errors.push(`${file}: zadanie ${mark.id} nie ma pola "${label}"`)
    }
    if (!NEGATIVE_HINTS.some((r) => r.test(body)))
      warnings.push(`${file}: zadanie ${mark.id} nie zawiera przypadku negatywnego w testach`)
    for (const p of PLACEHOLDERS)
      if (p.test(body)) {
        warnings.push(`${file}: zadanie ${mark.id} zawiera placeholder (${p})`)
        break
      }
    allTasks.push({ id: mark.id, title: mark.title, file, body })
  }
}

// zależności
const ids = new Set(allTasks.map((t) => t.id))
const dupes = allTasks.map((t) => t.id).filter((id, i, a) => a.indexOf(id) !== i)
for (const d of new Set(dupes)) errors.push(`zduplikowane ID w backlogu: ${d}`)
for (const t of allTasks) {
  const depsLine = t.body.match(/\*\*Zależy od:\*\*\s*(.+)/)
  if (!depsLine) continue
  const raw = depsLine[1].replace(/\*\*/g, '').trim()
  if (raw === '—' || raw === '-' || raw === '') continue
  for (const dep of raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (!ID_RE.test(dep)) {
      warnings.push(`${t.id}: "Zależy od" zawiera nierozpoznany wpis "${dep}"`)
      continue
    }
    if (!ids.has(dep)) errors.push(`${t.id} (${t.file}): zależy od nieistniejącego zadania "${dep}"`)
  }
}

console.log(`epików: ${files.length}`)
console.log(`zadań: ${allTasks.length}`)
console.log(`błędów: ${errors.length}`)
console.log(`ostrzeżeń: ${warnings.length}`)
if (warnings.length) {
  console.log('\nOSTRZEŻENIA:')
  for (const w of warnings) console.log('  ! ' + w)
}
if (errors.length) {
  console.log('\nBŁĘDY:')
  for (const e of errors) console.log('  x ' + e)
  process.exit(1)
}
console.log('\nStruktura backlogu poprawna.')

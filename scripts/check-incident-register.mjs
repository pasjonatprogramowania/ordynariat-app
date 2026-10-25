#!/usr/bin/env node
// R-13: walidacja rejestru incydentów i kompletności szablonów.
// Zasady: wpis bez daty wykrycia/oceny ryzyka jest błędny; "zgłoszono: tak"
// wymaga daty; incydent otwarty >90 dni wymaga zadania naprawczego.
// Uruchomienie: node scripts/check-incident-register.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DOC_PATH = join(ROOT, 'docs', 'architecture', 'incydenty.md')
const TEMPLATES_DIR = join(ROOT, 'docs', 'architecture', 'incydenty')

const REQUIRED_SECTIONS = [
  'Data wykrycia',
  'Data wystąpienia',
  'Opis',
  'Kategorie danych',
  'Liczba osób',
  'Ryzyko',
  'Zgłoszenie do organu',
  'Zawiadomienie osób',
  'Działania',
  'Zadanie naprawcze',
  'Data zamknięcia',
]
const PLACEHOLDER = /^(?:—|-|n\/d|brak|do wypełnienia|_)/i

/** Wpisy rejestru: wiersze tabeli w sekcji oznaczonej nagłówkiem "Rejestr incydentów". */
export function parseRegister(doc) {
  const lines = String(doc).split(/\r?\n/)
  const start = lines.findIndex((line) => /^#{1,3}\s+.*rejestr incydent/i.test(line))
  if (start < 0) return []
  const rows = []
  let inTable = false
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^#{1,3}\s+/.test(line) && inTable) break
    if (!/^\|/.test(line)) continue
    if (/\|\s*-{2,}/.test(line) || /^\|\s*Data wykrycia/i.test(line)) {
      inTable = true
      continue
    }
    if (!inTable) continue
    const cells = line.split('|').map((cell) => cell.trim())
    rows.push({
      line: index + 1,
      detectedAt: cells[1] ?? '',
      occurredAt: cells[2] ?? '',
      description: cells[3] ?? '',
      dataCategories: cells[4] ?? '',
      affected: cells[5] ?? '',
      risk: cells[6] ?? '',
      reportedAt: cells[7] ?? '',
      notifiedAt: cells[8] ?? '',
      actions: cells[9] ?? '',
      remediationIssue: cells[10] ?? '',
      closedAt: cells[11] ?? '',
    })
  }
  return rows.filter((row) => !PLACEHOLDER.test(row.detectedAt))
}

export function validateRegister(rows, now = new Date()) {
  const violations = []
  for (const row of rows) {
    const at = `incydenty.md:${row.line}`
    if (!row.detectedAt || PLACEHOLDER.test(row.detectedAt)) {
      violations.push(`${at}: brak daty wykrycia`)
      continue
    }
    if (!row.risk || PLACEHOLDER.test(row.risk)) {
      violations.push(`${at}: brak oceny ryzyka`)
    }
    if (/tak/i.test(row.reportedAt) && !/\d{4}-\d{2}-\d{2}/.test(row.reportedAt)) {
      violations.push(`${at}: zgłoszono do organu bez daty`)
    }
    const detected = Date.parse(row.detectedAt)
    const closed = Date.parse(row.closedAt)
    const open = Number.isNaN(closed)
    const ageDays = Number.isNaN(detected) ? 0 : (now.getTime() - detected) / (24 * 60 * 60 * 1000)
    if (open && ageDays > 90 && (!row.remediationIssue || PLACEHOLDER.test(row.remediationIssue))) {
      violations.push(`${at}: otwarty > 90 dni bez zadania naprawczego`)
    }
  }
  return { ok: violations.length === 0, violations, count: rows.length }
}

export function validateTemplates(directory) {
  const violations = []
  const files = readdirSync(directory).filter((name) => name.startsWith('_szablon') && name.endsWith('.md'))
  if (files.length < 3) violations.push('incydenty/: oczekiwano co najmniej 3 szablonów')
  for (const name of files) {
    const text = readFileSync(join(directory, name), 'utf8')
    const missing = REQUIRED_SECTIONS.filter((section) => !text.includes(section))
    if (missing.length > 0) {
      violations.push(`incydenty/${name}: brak sekcji: ${missing.join(', ')}`)
    }
  }
  return { ok: violations.length === 0, violations, files: files.length }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const register = validateRegister(parseRegister(readFileSync(DOC_PATH, 'utf8')))
  const templates = validateTemplates(TEMPLATES_DIR)
  const violations = [...register.violations, ...templates.violations]
  for (const violation of violations) console.error(violation)
  if (violations.length > 0) process.exit(1)
  console.log(`OK: ${register.count} incydentów, ${templates.files} szablonów, 0 naruszeń`)
}

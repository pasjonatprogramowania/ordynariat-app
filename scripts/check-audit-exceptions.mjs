#!/usr/bin/env node
// R-12: walidacja rejestru wyjątków podatności.
// Zasady: wyjątek musi mieć numer issue, datę wygaśnięcia w przyszłości,
// nie może dotyczyć podatności krytycznej.
// Uruchomienie: node scripts/check-audit-exceptions.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DOC_PATH = join(ROOT, 'docs', 'architecture', 'podatnosci.md')
const DISALLOWED = /^(?:—|-|n\/d|brak)$/i

export function parseExceptions(doc) {
  const rows = []
  const lines = String(doc).split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!/^\|/.test(line)) continue
    if (!/(?:CVE-\d{4}-\d+|GHSA-[a-z0-9-]+)/i.test(line)) continue
    const cells = line.split('|').map((cell) => cell.trim())
    rows.push({
      line: index + 1,
      package: cells[1] ?? '',
      advisory: cells[2] ?? '',
      reason: cells[3] ?? '',
      issue: cells[4] ?? '',
      expiresAt: cells[5] ?? '',
      owner: cells[6] ?? '',
    })
  }
  return rows
}

export function validateExceptions(rows, now = new Date()) {
  const violations = []
  for (const row of rows) {
    const at = `podatnosci.md:${row.line}`
    const issue = row.issue.replace(/`/g, '').trim()
    if (!issue || DISALLOWED.test(issue) || !/(?:#\d+|https?:\/\/|issue\s*\d+)/i.test(issue)) {
      violations.push(`${at}: wyjątek bez numeru issue`)
    }
    const expiry = row.expiresAt.replace(/`/g, '').trim()
    const parsed = Date.parse(expiry)
    if (Number.isNaN(parsed)) {
      violations.push(`${at}: wyjątek bez daty wygaśnięcia`)
    } else if (parsed <= now.getTime()) {
      violations.push(`${at}: wyjątek wygasł ${expiry}`)
    }
    if (/\b(?:critical|krytyczn)\w*/i.test(`${row.reason} ${row.advisory}`)) {
      violations.push(`${at}: podatność krytyczna nie może być wyjątkiem`)
    }
  }
  return { ok: violations.length === 0, violations, count: rows.length }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = parseExceptions(readFileSync(DOC_PATH, 'utf8'))
  const result = validateExceptions(rows)
  for (const violation of result.violations) console.error(violation)
  if (!result.ok) process.exit(1)
  console.log(`OK: ${result.count} wyjątków podatności, 0 naruszeń`)
}

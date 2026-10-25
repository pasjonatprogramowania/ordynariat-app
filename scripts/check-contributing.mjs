#!/usr/bin/env node
// Kontrola CONTRIBUTING.md (N-02): każda procedura w sekcji
// „Procedury krok po kroku" musi mieć numer, cel w jednym zdaniu,
// co najmniej 3 numerowane kroki i wskazany dowód wykonania.
// Procedura „na pół linijki" nie przechodzi.
//
// Użycie: node scripts/check-contributing.mjs [ścieżka-do-CONTRIBUTING.md]
// Kod wyjścia: 0 = wszystkie procedury kompletne, 1 = braki.
// Wypisuje liczbę procedur i każdy brak jako `<plik>:<linia>: <brak>`.
//
// Zero zależności: tylko node:fs i node:path.
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FILE = join(ROOT, 'CONTRIBUTING.md')

const SECTION_TITLE = 'Procedury krok po kroku'
const PROCEDURE_HEADING = /^###\s+Procedura\s+(\d+)\s+[—–-]\s*(.+?)\s*$/
const MIN_STEPS = 3

/**
 * Sprawdza procedury w sekcji „Procedury krok po kroku" podanego pliku.
 * @param {{ file?: string }} [options]
 * @returns {{ code: 0 | 1, errors: string[], procedures: { index: number, title: string, line: number }[] }}
 */
export function checkContributing({ file = DEFAULT_FILE } = {}) {
  const text = readFileSync(file, 'utf8')
  const abs = resolve(file)
  const rel = abs.startsWith(ROOT) ? relative(ROOT, abs).replaceAll('\\', '/') : abs
  const lines = text.split('\n')

  // Granice sekcji: od `## ...Procedury krok po kroku` do następnego `## `.
  let sectionStart = -1
  let sectionEnd = lines.length
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^#{1,2}\s+(.+?)\s*$/.exec(lines[i])
    if (!match) continue
    if (match[0].startsWith('##') && match[1].includes(SECTION_TITLE)) {
      sectionStart = i
      continue
    }
    if (sectionStart !== -1 && /^##\s+/.test(lines[i])) {
      sectionEnd = i
      break
    }
  }

  const errors = []
  const procedures = []
  if (sectionStart === -1) {
    errors.push(`${rel}:1: brak sekcji „${SECTION_TITLE}"`)
    return { code: 1, errors, procedures }
  }

  for (let i = sectionStart + 1; i < sectionEnd; i += 1) {
    const heading = PROCEDURE_HEADING.exec(lines[i])
    if (!heading) continue
    const line = i + 1
    procedures.push({ index: Number(heading[1]), title: heading[2], line })

    // Ciało procedury: do następnego nagłówka ### albo ##.
    let bodyEnd = sectionEnd
    for (let j = i + 1; j < sectionEnd; j += 1) {
      if (/^#{1,3}\s+/.test(lines[j])) {
        bodyEnd = j
        break
      }
    }
    const body = lines.slice(i + 1, bodyEnd).join('\n')

    if (!body.includes('**Cel:**')) {
      errors.push(`${rel}:${line}: procedura ${heading[1]} bez **Cel:**`)
    }
    const steps = body.split('\n').filter((l) => /^\s*\d+[.)]\s+\S/.test(l))
    if (steps.length < MIN_STEPS) {
      errors.push(
        `${rel}:${line}: procedura ${heading[1]} ma ${steps.length} kroki, wymagane co najmniej ${MIN_STEPS}`,
      )
    }
    if (!body.includes('**Dowód:**')) {
      errors.push(`${rel}:${line}: procedura ${heading[1]} bez **Dowód:**`)
    }
  }

  if (procedures.length === 0) {
    errors.push(
      `${rel}:${sectionStart + 1}: sekcja „${SECTION_TITLE}" nie zawiera procedur (oczekiwano nagłówków \`### Procedura <N> — <nazwa>\`)`,
    )
  }

  return { code: errors.length > 0 ? 1 : 0, errors, procedures }
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url)
if (isCli) {
  const file = process.argv[2] ? resolve(ROOT, process.argv[2]) : DEFAULT_FILE
  const { code, errors, procedures } = checkContributing({ file })
  console.log(`Procedury: ${procedures.length}`)
  for (const p of procedures) console.log(`- ${p.index}: ${p.title}`)
  for (const e of errors) console.error(e)
  process.exitCode = code
}

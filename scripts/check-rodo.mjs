#!/usr/bin/env node
// R-01: bramka kompletności rejestru RODO (docs/architecture/rodo.md).
// Sprawdza: sekcje 1-12, wypełnione kolumny §2, istniejące ID zadań,
// obecność każdej kolekcji z model-danych.md §3 oraz znacznik BLOKADA PRODUKCJI.
// Uruchomienie: node scripts/check-rodo.mjs
// Kod wyjścia: 0/1; naruszenia w formacie <plik>:<linia>: <opis>.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RODO_PATH = join(ROOT, 'docs', 'architecture', 'rodo.md')
const MODEL_PATH = join(ROOT, 'docs', 'architecture', 'model-danych.md')
const EPICS_DIR = join(ROOT, 'docs', 'backlog', 'epiki')
const TASKS_DIR = join(ROOT, 'docs', 'backlog', 'zadania')
const TASK_ID = /\b[A-Z]{1,3}-\d{2}\b/g
const REQUIRED_SECTIONS = Array.from({ length: 12 }, (_, index) => index + 1)

export function collectionsFromModel(modelText) {
  const names = new Set()
  for (const line of modelText.split(/\r?\n/)) {
    const match = line.match(/^###\s+3\.\d+(?:\.\d+)?\s+`([a-z_]+)`/)
    if (match) names.add(match[1])
  }
  return names
}

export function taskIdsFrom(text) {
  return new Set(String(text).match(TASK_ID) ?? [])
}

export function parseGoals(rodoText) {
  const lines = rodoText.split(/\r?\n/)
  const start = lines.findIndex((line) => /^##\s+2\./.test(line))
  const end = lines.findIndex((line, index) => index > start && /^##\s+3\./.test(line))
  if (start < 0 || end < 0) return []
  const goals = []
  for (let index = start + 1; index < end; index += 1) {
    const line = lines[index]
    if (!/^\|\s*\d+\s*\|/.test(line)) continue
    const cells = line.split('|').map((cell) => cell.trim())
    goals.push({
      line: index + 1,
      number: cells[1] ?? '',
      purpose: cells[2] ?? '',
      data: cells[4] ?? '',
      legalBasis: cells[5] ?? '',
      recipients: cells[6] ?? '',
      retention: cells[7] ?? '',
    })
  }
  return goals
}

const isEmptyCell = (value) => value === '' || value === '—' || value === '-' || value === 'n/d'

export function checkRodo({ rodoText, modelText, epicTexts }) {
  const violations = []
  const sections = new Set()
  for (const line of rodoText.split(/\r?\n/)) {
    const match = line.match(/^##\s+(\d+)\./)
    if (match) sections.add(Number(match[1]))
  }
  for (const required of REQUIRED_SECTIONS) {
    if (!sections.has(required)) {
      violations.push(`rodo.md: brak sekcji §${required}`)
    }
  }

  const goals = parseGoals(rodoText)
  if (goals.length === 0) violations.push('rodo.md: §2 nie zawiera wierszy rejestru')
  for (const goal of goals) {
    if (isEmptyCell(goal.legalBasis)) {
      violations.push(`rodo.md:${goal.line}: pusta podstawa prawna w celu ${goal.number}`)
    }
    if (isEmptyCell(goal.retention)) {
      violations.push(`rodo.md:${goal.line}: pusta retencja w celu ${goal.number}`)
    }
  }

  const knownIds = taskIdsFrom(epicTexts)
  const usedIds = taskIdsFrom(rodoText)
  let unknownIds = 0
  for (const id of [...usedIds].sort()) {
    if (!knownIds.has(id)) {
      unknownIds += 1
      violations.push(`rodo.md: nieznane ID zadania ${id} (brak w docs/backlog/epiki)`)
    }
  }

  const collections = collectionsFromModel(modelText)
  const section2 = rodoText.slice(rodoText.search(/^##\s+2\./m), rodoText.search(/^##\s+3\./m))
  let missingCollections = 0
  for (const collection of [...collections].sort()) {
    if (!section2.includes(`\`${collection}\``)) {
      missingCollections += 1
      violations.push(`rodo.md: kolekcja \`${collection}\` nie występuje w §2`)
    }
  }

  if (!/BLOKADA PRODUKCJI/.test(rodoText)) {
    violations.push('rodo.md: §9 nie zawiera znacznika BLOKADA PRODUKCJI')
  }
  if (!/R-10/.test(rodoText)) {
    violations.push('rodo.md: §9 nie linkuje do R-10')
  }

  return {
    ok: violations.length === 0,
    violations,
    stats: {
      sections: sections.size,
      goals: goals.length,
      unknownIds,
      missingCollections,
    },
  }
}

function readEpics() {
  const parts = []
  for (const name of readdirSync(EPICS_DIR)) {
    if (name.endsWith('.md')) parts.push(readFileSync(join(EPICS_DIR, name), 'utf8'))
  }
  // Pakiety robocze (Z-NN) są jednostkami pracy i mają prawo występować w rejestrze.
  for (const name of readdirSync(TASKS_DIR)) {
    if (/^Z-\d{2}\.md$/.test(name)) parts.push(name.replace('.md', ''))
  }
  return parts.join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = checkRodo({
    rodoText: readFileSync(RODO_PATH, 'utf8'),
    modelText: readFileSync(MODEL_PATH, 'utf8'),
    epicTexts: readEpics(),
  })
  for (const violation of result.violations) {
    console.error(`docs/architecture/rodo.md: ${violation}`)
  }
  if (!result.ok) process.exit(1)
  console.log(
    `OK: ${result.stats.sections} sekcji, ${result.stats.goals} celów, ${result.stats.unknownIds} nieznanych ID`,
  )
}

#!/usr/bin/env node
/**
 * Bramka wymaganych scenariuszy E2E (#395).
 *
 * Playwright kończy się kodem 0, gdy test jest pominięty - krytyczny scenariusz
 * może zniknąć z bramki, a raport nadal wygląda na zielony. Skrypt czyta raport
 * JSON Playwrighta i failuje, gdy test z pliku na liście wymaganych jest
 * pominięty albo nieudany, albo gdy plik w ogóle nie wystąpił w raporcie.
 *
 * Użycie: node scripts/check-e2e-required.mjs [raport-playwright.json]
 * Kod wyjścia: 0 = wszystkie wymagane wykonane, 1 = naruszenie, 2 = brak raportu.
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** Pliki, których wyniki muszą być w każdym przebiegu E2E (co najmniej z issue #395). */
export const REQUIRED_FILES = [
  'tests/e2e/chat-e2ee.spec.ts',
  'tests/e2e/login-otp.spec.ts',
  'tests/e2e/offline.spec.ts',
  'tests/e2e/admin-navigation.spec.ts',
  'tests/e2e/security-headers.spec.ts',
  'tests/e2e/xss.spec.ts',
  // Transmisja mszy (#594): w CI wymaga Icecasta (docker-compose.e2e.yml).
  'tests/e2e/live-mass.spec.ts',
]

const normalize = (file) => String(file ?? '').replaceAll('\\', '/')

// Raport Playwrighta zapisuje ścieżkę względem rootDir (tests/e2e), np. "chat-e2ee.spec.ts".
const matchRequired = (file, requiredFiles) =>
  requiredFiles.find((required) => required === file || required.endsWith(`/${file}`))

const collectSpecs = (suites, specs = []) => {
  for (const suite of suites ?? []) {
    specs.push(...(suite.specs ?? []))
    collectSpecs(suite.suites, specs)
  }
  return specs
}

/**
 * Zwraca liczby i listę problemów dla raportu JSON Playwrighta.
 * @returns {{ counts: { passed: number, failed: number, skipped: number }, problems: string[] }}
 */
export const checkRequired = (report, requiredFiles = REQUIRED_FILES) => {
  const counts = { passed: 0, failed: 0, skipped: 0 }
  const problems = []
  const seen = new Set()
  for (const spec of collectSpecs(report.suites)) {
    const file = matchRequired(normalize(spec.file), requiredFiles)
    if (!file) continue
    seen.add(file)
    for (const test of spec.tests ?? []) {
      const where = `${file} :: ${spec.title} [${test.projectName ?? '?'}]`
      if (test.status === 'skipped') {
        counts.skipped++
        problems.push(`POMINIĘTY: ${where}`)
      } else if (test.status === 'unexpected') {
        counts.failed++
        problems.push(`NIEWDANY: ${where}`)
      } else {
        counts.passed++
      }
    }
  }
  for (const file of requiredFiles) {
    if (!seen.has(file)) problems.push(`BRAK WYNIKU: ${file} nie wystąpił w raporcie`)
  }
  return { counts, problems }
}

const main = () => {
  const args = process.argv.slice(2)
  const reportPaths = args.length > 0 ? args : ['test-results/playwright.json']
  const suites = []
  for (const reportPath of reportPaths) {
    if (!existsSync(reportPath)) {
      console.error(`Brak raportu Playwrighta: ${reportPath}`)
      process.exitCode = 2
      return
    }
    const report = JSON.parse(readFileSync(reportPath, 'utf8'))
    suites.push(...(report.suites ?? []))
  }
  const { counts, problems } = checkRequired({ suites })
  console.log(
    `E2E wymagane: wykonane ${counts.passed}, nieudane ${counts.failed}, pominięte ${counts.skipped} (plików: ${REQUIRED_FILES.length}, raportów: ${reportPaths.length})`,
  )
  if (problems.length > 0) {
    console.error(`Bramka wymaganych scenariuszy E2E jest czerwona:\n- ${problems.join('\n- ')}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()

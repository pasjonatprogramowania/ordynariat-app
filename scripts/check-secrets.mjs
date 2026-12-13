#!/usr/bin/env node
// R-14: bramka inwentarza sekretów i higieny .env.example.
// Sprawdza: każdy klucz sekretopodobny z .env.example ma wiersz w sekrety.md,
// brak wartości wyglądających na prawdziwy sekret, brak pliku .env w repo,
// brak `echo` z `secrets.` w workflow.
// Uruchomienie: node scripts/check-secrets.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ENV_PATH = join(ROOT, '.env.example')
const SECRETS_DOC = join(ROOT, 'docs', 'architecture', 'sekrety.md')
const WORKFLOWS_DIR = join(ROOT, '.github', 'workflows')

const SECRET_NAME = /_(?:KEY|PASSWORD|TOKEN|SECRET|PEPPER|SALT)$/
const NON_SECRET_VALUE = /^(?:https?:\/\/|true$|false$|\d+$)/i
const PLACEHOLDER = /ZMIEŃ|ZMIEN|zmien|example|change|TODO|do-ustalenia|<|>/i
const CHECKSUM_NAME = /_SHA256$/
const NON_SECRET_NAME =
  /_(?:NAME|EMAIL|HOST|PORT|DOMAIN|URL|MODE|MODEL|VERSION|ENV|TZ|LIMIT|SHA256|HOUR|DAYS|SECONDS|DEST|RECIPIENT)$|^(?:NODE_ENV|TZ|APP_ENV|APP_DOMAIN|PB_VERSION|PB_MEM_LIMIT|GOMEMLIMIT|VITE_.*)$/

export function parseEnv(text) {
  const vars = []
  const lines = String(text).split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^\s*#/.test(line)) continue
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/)
    if (!match) continue
    vars.push({ name: match[1], value: match[2].trim(), line: index + 1 })
  }
  return vars
}

export function inventoryNames(doc) {
  const names = new Set()
  for (const match of String(doc).matchAll(/`([A-Z][A-Z0-9_]{2,})`/g)) {
    names.add(match[1])
  }
  return names
}

export function checkSecrets({ envText, secretsDoc, hasEnvFile, workflows }) {
  const violations = []
  const vars = parseEnv(envText)
  const inventory = inventoryNames(secretsDoc)

  for (const variable of vars) {
    if (!SECRET_NAME.test(variable.name)) continue
    if (!inventory.has(variable.name)) {
      violations.push(`.env.example:${variable.line}: ${variable.name} brak w inwentarzu`)
    }
  }

  for (const variable of vars) {
    if (variable.value === '') continue
    if (PLACEHOLDER.test(variable.value)) continue
    if (NON_SECRET_VALUE.test(variable.value)) continue
    if (CHECKSUM_NAME.test(variable.name)) continue
    if (NON_SECRET_NAME.test(variable.name)) continue
    if (variable.value.length > 20) {
      violations.push(`.env.example:${variable.line}: wartość ${variable.name} wygląda na sekret`)
    }
  }

  if (hasEnvFile) {
    violations.push('repo: plik .env istnieje (powinien być tylko .env.example)')
  }

  for (const workflow of workflows) {
    const lines = String(workflow.content).split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      if (/echo\b[^\n]*\$\{\{\s*secrets\./i.test(lines[index])) {
        violations.push(`${workflow.path}:${index + 1}: echo z sekretem w logu CI`)
      }
    }
  }

  return { ok: violations.length === 0, violations, checked: vars.length }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const workflows = existsSync(WORKFLOWS_DIR)
    ? readdirSync(WORKFLOWS_DIR)
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => ({
          path: relative(ROOT, join(WORKFLOWS_DIR, name)),
          content: readFileSync(join(WORKFLOWS_DIR, name), 'utf8'),
        }))
    : []
  const result = checkSecrets({
    envText: readFileSync(ENV_PATH, 'utf8'),
    secretsDoc: readFileSync(SECRETS_DOC, 'utf8'),
    hasEnvFile: existsSync(join(ROOT, '.env')),
    workflows,
  })
  for (const violation of result.violations) console.error(violation)
  if (!result.ok) process.exit(1)
  console.log(`OK: ${result.checked} zmiennych .env.example, inwentarz kompletny`)
}

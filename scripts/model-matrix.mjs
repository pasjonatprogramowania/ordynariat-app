#!/usr/bin/env node
/**
 * Macierz modeli asystenta (#463) — wypisuje tabelę Markdown i opcjonalnie JSON.
 * Nie pobiera modeli i nie wychodzi do sieci: liczy macierz z kodu packages/shared
 * (warstwa wyboru modelu/wariantu).
 *
 * Użycie: node scripts/model-matrix.mjs [--backend gpu|wasm] [--model small|standard|medium]... [--json <plik>]
 */
import { registerHooks } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'

// Node >= 22.18 usuwa typy z .ts; importy w packages/shared/src mają końcówki .js.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (
        specifier.startsWith('.') &&
        specifier.endsWith('.js') &&
        context.parentURL?.includes('/packages/shared/src/')
      ) {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context)
      }
      throw error
    }
  },
})

const { modelMatrix } = await import('../packages/shared/src/localModelMatrix.ts')

const BACKENDS = ['gpu', 'wasm']
const MODELS = ['small', 'standard', 'medium']

let values
try {
  ;({ values } = parseArgs({
    options: {
      backend: { type: 'string' },
      model: { type: 'string', multiple: true },
      json: { type: 'string' },
    },
    strict: true,
  }))
} catch (error) {
  console.error(`Błąd argumentów: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}

const backend = values.backend
if (backend !== undefined && !BACKENDS.includes(backend)) {
  console.error(`Nieznany backend: ${backend}. Dozwolone: ${BACKENDS.join(', ')}`)
  process.exit(2)
}
const models = values.model ?? []
for (const model of models) {
  if (!MODELS.includes(model)) {
    console.error(`Nieznany model: ${model}. Dozwolone: ${MODELS.join(', ')}`)
    process.exit(2)
  }
}

const rows = modelMatrix({
  ...(backend !== undefined ? { backend } : {}),
  ...(models.length > 0 ? { models } : {}),
})

const report = {
  generatedAt: new Date().toISOString(),
  backend: backend ?? 'all',
  ok: rows.every((r) => r.ok),
  rows,
}

console.log('| profil | backend | model | wynik | oczekiwane | warianty | zgodność |')
console.log('| --- | --- | --- | --- | --- | --- | --- |')
for (const r of rows) {
  console.log(
    `| ${r.profile} | ${r.backend} | ${r.model} | ${r.outcome} | ${r.expected} | ${r.variants.join(', ') || '—'} | ${r.compatibility.level} |`,
  )
}

if (values.json !== undefined) {
  mkdirSync(dirname(values.json), { recursive: true })
  writeFileSync(values.json, JSON.stringify(report, null, 2) + '\n')
  console.log(`Zapisano: ${values.json}`)
}

if (!report.ok) {
  const bad = rows.filter((r) => !r.ok)
  for (const r of bad) {
    console.error(`Rozbieżność: ${r.profile} / ${r.model}: wynik=${r.outcome}, oczekiwano=${r.expected}`)
  }
  process.exit(1)
}

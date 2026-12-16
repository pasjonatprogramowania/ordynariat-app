// Test statyczny (#245): każda wartość wstrzykiwana do filtra PocketBase musi
// escapować najpierw backslash, a dopiero potem cudzysłów. Sama zamiana `"` na
// `\"` pozwala zamknąć string przez `\"` i dopisać warunek filtra.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const SCAN_DIRS = [
  join(ROOT, 'apps', 'web', 'src'),
  join(ROOT, 'apps', 'admin', 'src'),
  join(ROOT, 'packages', 'shared', 'src'),
  join(ROOT, 'packages', 'api-client', 'src'),
]

const walkFiles = (dir) => {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...walkFiles(full))
    else if (
      /\.(ts|tsx|js|mjs|vue)$/.test(entry) &&
      !/\.(test|spec)\./.test(entry) &&
      !full.includes('__tests__')
    ) {
      out.push(full)
    }
  }
  return out
}

// Fragmenty kodu źródłowego (nie wyrażenia regularne):
//   .replace(/"/g, '\\"')  - escapowanie wyłącznie cudzysłowu (podatne na `\"`)
//   .replace(/\\/g, '\\\\') - escapowanie backslashu (poprawne)
const QUOTE_ESCAPE = String.raw`.replace(/"/g, '\\"')`
const BACKSLASH_ESCAPE = String.raw`.replace(/\\/g, '\\\\')`

describe('security: escapowanie filtrów PocketBase (#245)', () => {
  it('żaden kod nie escapuje wyłącznie cudzysłowu bez backslashu', () => {
    const violations = []
    for (const dir of SCAN_DIRS) {
      for (const file of walkFiles(dir)) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/)
        lines.forEach((line, index) => {
          if (line.includes(QUOTE_ESCAPE) && !line.includes(BACKSLASH_ESCAPE)) {
            violations.push(`${relative(ROOT, file).replaceAll('\\', '/')}:${index + 1}: ${line.trim()}`)
          }
        })
      }
    }
    assert.deepEqual(violations, [])
  })
})

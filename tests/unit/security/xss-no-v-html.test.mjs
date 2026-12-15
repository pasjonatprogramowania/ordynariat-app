// Test statyczny (#244): treści z API nie mogą trafiać do `v-html`.
// Jedyny dozwolony wyjątek w repozytorium to `RichText.vue` (ADR-0066),
// który zawsze przepuszcza wejście przez `sanitizeRichText`.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const SCAN_DIRS = [
  join(ROOT, 'apps', 'web', 'src'),
  join(ROOT, 'apps', 'admin', 'src'),
  join(ROOT, 'packages', 'ui', 'src'),
]
const ALLOWED = new Set(['packages/ui/src/components/RichText.vue'])
const V_HTML_ELEMENT = /<[^>]*\sv-html\b/

const walkVue = (dir) => {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...walkVue(full))
    else if (entry.endsWith('.vue')) out.push(full)
  }
  return out
}

describe('security: brak v-html na treściach użytkownika (#244)', () => {
  it('apps/* i packages/ui używają v-html tylko w dozwolonym RichText.vue (ADR-0066)', () => {
    const violations = []
    const found = []
    for (const dir of SCAN_DIRS) {
      for (const file of walkVue(dir)) {
        const rel = relative(ROOT, file).replaceAll('\\', '/')
        if (!V_HTML_ELEMENT.test(readFileSync(file, 'utf8'))) continue
        found.push(rel)
        if (!ALLOWED.has(rel)) violations.push(rel)
      }
    }
    assert.deepEqual(violations, [])
    assert.deepEqual(found.sort(), [...ALLOWED].sort())
  })

  it('dozwolony RichText.vue sanityzuje wejście przed v-html', () => {
    const source = readFileSync(join(ROOT, 'packages', 'ui', 'src', 'components', 'RichText.vue'), 'utf8')
    assert.match(source, /sanitizeRichText/)
    assert.match(source, /v-html="safeHtml"/)
  })
})

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const SCAN_DIRS = [
  join(ROOT, 'apps', 'web', 'src'),
  join(ROOT, 'apps', 'admin', 'src'),
  join(ROOT, 'packages', 'shared', 'src'),
  join(ROOT, 'packages', 'api-client', 'src'),
  join(ROOT, 'packages', 'ui', 'src'),
]

const FORBIDDEN_PATTERNS = [/CLOUDFLARE_API_TOKEN/, /VITE_CLOUDFLARE/, /api\.cloudflare\.com/]

function walkFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...walkFiles(full))
    else if (/\.(ts|tsx|js|mjs|vue)$/.test(entry)) out.push(full)
  }
  return out
}

describe('security: zero kluczy i wywołań Cloudflare w kodzie klienta (#482)', () => {
  it('brak CLOUDFLARE_API_TOKEN, VITE_CLOUDFLARE* i api.cloudflare.com w apps/web, apps/admin i packages/*', () => {
    const violations = []
    for (const dir of SCAN_DIRS) {
      for (const file of walkFiles(dir)) {
        const content = readFileSync(file, 'utf8')
        for (const pattern of FORBIDDEN_PATTERNS) {
          if (pattern.test(content)) {
            violations.push(`${file}: pasuje do zakazanego wzorca ${pattern}`)
          }
        }
      }
    }
    assert.deepEqual(violations, [])
  })
})

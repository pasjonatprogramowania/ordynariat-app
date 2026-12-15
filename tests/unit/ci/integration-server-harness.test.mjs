// Helper testów integracyjnych (tests/integration/_server.mjs) musi znosić duże
// wyjście PocketBase: `migrate up` w trybie dev wypisuje ~1 MB, a domyślny
// maxBuffer spawnSync to 1 MiB (ENOBUFS, #504). Test jest w test:unit, więc
// działa też w jobie `test` na PR.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sh } from '../../integration/_server.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const readSource = (relativePath) => readFileSync(join(ROOT, relativePath), 'utf8')

test('sh() zwraca wyjście większe niż 1 MiB (maxBuffer jak w scripts/check-migrations.mjs)', () => {
  const bytes = 2 * 1024 * 1024
  const result = sh(process.execPath, ['-e', `process.stdout.write('x'.repeat(${bytes}))`], {})
  assert.equal(result.length, bytes)
})

// Tryb dev PocketBase (domyślny, gdy binarka leży w katalogu tymczasowym) wypisuje każde
// zapytanie SQL i treść maili z kodem OTP. Każde wywołanie w bramce i w harnessie wyłącza go jawnie.
const PB_CALLS = [
  ['migrate up', /'migrate',\s*'up'[^\]]*'--dev=false'/],
  ['superuser upsert', /'superuser',\s*'upsert'[^\]]*'--dev=false'/],
  ['serve', /'serve'[^\]]*'--dev=false'/],
]

for (const file of ['scripts/check-migrations.mjs', 'tests/integration/_server.mjs']) {
  test(`${file}: migrate up, superuser upsert i serve wyłączają tryb dev (--dev=false, #504)`, () => {
    const source = readSource(file)
    for (const [name, pattern] of PB_CALLS) {
      assert.match(source, pattern, `brak --dev=false w wywołaniu ${name} (${file})`)
    }
  })
}

// Skrypty seeda i narzędzia: hasła z kryptograficznego generatora, wspólna funkcja
// osłaniająca wartości filtrów i brak haseł w komunikatach błędów.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SEED_DIR = join(ROOT, 'apps', 'api', 'seed')
const SEEDS = readdirSync(SEED_DIR)
  .filter((name) => name.endsWith('.mjs'))
  .map((name) => join(SEED_DIR, name))

for (const file of [...SEEDS, join(ROOT, 'scripts', 'content-import.mjs')]) {
  const name = file.slice(ROOT.length + 1).replaceAll('\\', '/')
  const source = readFileSync(file, 'utf8')

  test(name + ': hasła nie powstają z Math.random', () => {
    assert.ok(!/Math\.random/.test(source))
  })

  test(name + ': filtr nie osłania samego apostrofu (zostawia znak \\)', () => {
    assert.ok(!/replace\(\/'\/g/.test(source))
  })
}

test('check-migrations: błąd polecenia superuser nie wypisuje hasła administratora', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-migrations-'))
  try {
    // Atrapa PocketBase: node z preloadem; migracje się udają, konto administratora nie.
    const preload = join(dir, 'fake-pocketbase.cjs')
    writeFileSync(
      preload,
      "if (process.argv.includes('up')) process.exit(0)\n" +
        "if (process.argv.includes('upsert')) { console.error('atrapa: odmowa'); process.exit(1) }\n",
    )
    const password = 'przykladowe-haslo-z-testu'
    const result = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-migrations.mjs')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PB_BIN: process.execPath,
        PB_ADMIN_PASSWORD: password,
        NODE_OPTIONS: '--require=' + JSON.stringify(preload),
      },
    })
    const output = result.stdout + result.stderr
    assert.equal(result.status, 1, output)
    assert.match(output, /superuser upsert/)
    assert.match(output, /atrapa: odmowa/)
    assert.ok(!output.includes(password), 'hasło w komunikacie błędu')
    const dataDir = /Katalog danych: (.+)/.exec(output)?.[1].trim()
    assert.ok(dataDir && !existsSync(dataDir), 'po błędzie został katalog danych')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

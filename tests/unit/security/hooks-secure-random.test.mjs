// Hasła techniczne i kody parowania w hookach muszą być losowe kryptograficznie:
// Math.random da się przewidzieć. W PocketBase służy do tego $security.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const HOOKS = fileURLToPath(new URL('../../../apps/api/hooks', import.meta.url))

test('hooki nie używają Math.random', () => {
  const files = readdirSync(HOOKS, { recursive: true }).filter((name) => name.endsWith('.js'))
  assert.ok(files.length > 10, 'nie znaleziono hooków')
  const found = files.filter((name) => readFileSync(join(HOOKS, name), 'utf8').includes('Math.random'))
  assert.deepEqual(found, [])
})

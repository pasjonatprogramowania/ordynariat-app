/**
 * Test manifestu zestawu referencyjnego (issue #596, część B).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const dataDir = path.join(here, '..', 'eval', 'live-mass', 'data')
const manifest = JSON.parse(readFileSync(path.join(dataDir, 'references.json'), 'utf8'))

test('manifest pokrywa 6 języków i ma slot SHA nagrania', () => {
  assert.deepEqual([...manifest.languages].sort(), ['de', 'en', 'es', 'fr', 'it', 'pt'])
  for (const lang of manifest.languages) {
    assert.ok(
      manifest.entries.some((entry) => entry.lang === lang),
      `brak pozycji dla ${lang}`,
    )
  }
  for (const entry of manifest.entries) {
    assert.ok('audioSha256' in entry)
    assert.ok(entry.audioSha256 === null || /^[0-9a-f]{64}$/.test(entry.audioSha256))
    if (entry.reference) assert.ok(existsSync(path.join(dataDir, entry.reference)), entry.reference)
  }
})

test('czytanie syntetyczne ma referencję i tłumaczenie w repo', () => {
  const entry = manifest.entries.find((e) => e.id === 'synthetic-reading_fr')
  assert.ok(entry)
  assert.equal(entry.lang, 'fr')
  assert.equal(entry.reference, 'fr_reading.txt')
  assert.equal(entry.translation, 'pl_reading.txt')
  assert.equal(entry.audioFile, 'synthetic-reading_fr.16k.wav')
})

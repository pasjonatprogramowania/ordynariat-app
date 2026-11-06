// Test kopiowania dokumentów: build mobilny wymaga treści, więc brak źródła
// nie może kończyć się cichym sukcesem.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncDocuments } from '../../../scripts/sync-documents.mjs'

const tempDir = () => mkdtempSync(join(tmpdir(), 'ordynariat-docs-'))

test('kopiuje źródło i usuwa stare pliki docelowe', () => {
  const dir = tempDir()
  try {
    const source = join(dir, 'source')
    const target = join(dir, 'target')
    mkdirSync(source)
    mkdirSync(target)
    writeFileSync(join(source, 'plan.pdf'), 'pdf')
    writeFileSync(join(target, 'stale.pdf'), 'stale')

    assert.equal(syncDocuments({ source, target }), true)
    assert.equal(readFileSync(join(target, 'plan.pdf'), 'utf8'), 'pdf')
    assert.equal(existsSync(join(target, 'stale.pdf')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('brak źródła przy requireDocuments kończy się błędem', () => {
  const dir = tempDir()
  try {
    const source = join(dir, 'missing')
    const target = join(dir, 'target')

    assert.throws(() => syncDocuments({ source, target, requireDocuments: true }), /wymaga dokumentów/)
    assert.equal(existsSync(target), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('brak źródła bez wymogu kończy się jawnym pominięciem', () => {
  const dir = tempDir()
  try {
    const source = join(dir, 'missing')
    const target = join(dir, 'target')

    assert.equal(syncDocuments({ source, target }), false)
    assert.equal(existsSync(target), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

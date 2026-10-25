import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkDocsCommands } from '../../../scripts/check-docs-commands.mjs'

let tmp = ''

afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = ''
})

function makeRoot() {
  tmp = mkdtempSync(join(tmpdir(), 'check-docs-commands-'))
  writeFileSync(tmp + '/package.json', JSON.stringify({ scripts: { test: 'vitest run' } }))
  return tmp
}

describe('checkDocsCommands', () => {
  it('npm run nie-ma-takiego daje kod 1', () => {
    const root = makeRoot()
    const file = join(root, 'doc.md')
    writeFileSync(file, '# Tytuł\n\nUruchom `npm run nie-ma-takiego`.\n')
    const { exitCode, issues } = checkDocsCommands({ root, files: [file] })
    expect(exitCode).toBe(1)
    expect(issues).toHaveLength(1)
    expect(issues[0].line).toBe(3)
  })

  it('npm run test daje kod 0', () => {
    const root = makeRoot()
    const file = join(root, 'doc.md')
    writeFileSync(file, '# Tytuł\n\nUruchom `npm run test`.\n')
    const { exitCode, issues } = checkDocsCommands({ root, files: [file] })
    expect(exitCode).toBe(0)
    expect(issues).toHaveLength(0)
  })

  it('node scripts/nie-ma.mjs daje kod 1', () => {
    const root = makeRoot()
    const file = join(root, 'doc.md')
    writeFileSync(file, '# Tytuł\n\nUruchom `node scripts/nie-ma.mjs`.\n')
    const { exitCode } = checkDocsCommands({ root, files: [file] })
    expect(exitCode).toBe(1)
  })
})

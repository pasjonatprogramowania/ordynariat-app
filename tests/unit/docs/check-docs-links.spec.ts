import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkDocsLinks } from '../../../scripts/check-docs-links.mjs'

let tmp = ''

afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = ''
})

function makeRoot() {
  tmp = mkdtempSync(join(tmpdir(), 'check-docs-links-'))
  return tmp
}

describe('checkDocsLinks', () => {
  it('link do nieistniejącego pliku daje kod 1 z numerem linii', () => {
    const root = makeRoot()
    const file = join(root, 'doc.md')
    writeFileSync(file, '# Tytuł\n\nZobacz [gdzieś](nie-ma-takiego.md).\n')
    const { exitCode, issues } = checkDocsLinks({ root, files: [file] })
    expect(exitCode).toBe(1)
    expect(issues).toHaveLength(1)
    expect(issues[0].line).toBe(3)
  })

  it('link z kotwicą do istniejącego nagłówka daje kod 0', () => {
    const root = makeRoot()
    const target = join(root, 'cel.md')
    writeFileSync(target, '# Moja Sekcja\n\nTreść.\n')
    const file = join(root, 'doc.md')
    writeFileSync(file, '# Tytuł\n\nZobacz [tam](cel.md#moja-sekcja).\n')
    const { exitCode, issues } = checkDocsLinks({ root, files: [file, target] })
    expect(exitCode).toBe(0)
    expect(issues).toHaveLength(0)
  })

  it('kotwica do nieistniejącej sekcji daje kod 1', () => {
    const root = makeRoot()
    const target = join(root, 'cel.md')
    writeFileSync(target, '# Moja Sekcja\n\nTreść.\n')
    const file = join(root, 'doc.md')
    writeFileSync(file, '# Tytuł\n\nZobacz [tam](cel.md#nie-ma-takiej-sekcji).\n')
    const { exitCode } = checkDocsLinks({ root, files: [file, target] })
    expect(exitCode).toBe(1)
  })

  it('plik w legacy/ z martwym linkiem daje kod 0 (wyjątek historyczny)', () => {
    const root = makeRoot()
    mkdirSync(join(root, 'legacy'), { recursive: true })
    const file = join(root, 'legacy', 'stary.md')
    writeFileSync(file, '# Stary\n\nZobacz [gdzieś](nie-ma-takiego.md).\n')
    const { exitCode, issues } = checkDocsLinks({ root, files: [file] })
    expect(exitCode).toBe(0)
    expect(issues).toHaveLength(0)
  })
})

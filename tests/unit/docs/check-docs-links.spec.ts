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
  // Nowa zależność potrafi trafić do apps/*/node_modules, a jej README ma martwe linki (#787).
  it('pomija README paczek z node_modules na każdym poziomie', () => {
    const root = makeRoot()
    for (const dir of ['node_modules/a', 'apps/web/node_modules/b']) {
      mkdirSync(join(root, dir), { recursive: true })
      writeFileSync(join(root, dir, 'README.md'), '[licencja](nie-ma-takiego.md)\n')
    }
    writeFileSync(join(root, 'apps/web/README.md'), '[opis](nie-ma-takiego.md)\n')
    const { issues } = checkDocsLinks({ root })
    expect(issues.map((issue) => issue.file)).toEqual([expect.stringMatching(/apps.web.README\.md$/)])
  })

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

  it('plik w docs/recon/ z martwym linkiem daje kod 0 (wyjątek historyczny)', () => {
    const root = makeRoot()
    mkdirSync(join(root, 'docs', 'recon'), { recursive: true })
    const file = join(root, 'docs', 'recon', 'stary.md')
    writeFileSync(file, '# Stary\n\nZobacz [gdzieś](nie-ma-takiego.md).\n')
    const { exitCode, issues } = checkDocsLinks({ root, files: [file] })
    expect(exitCode).toBe(0)
    expect(issues).toHaveLength(0)
  })
})

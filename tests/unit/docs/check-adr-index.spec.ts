import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkAdrIndex } from '../../../scripts/check-adr-index.mjs'

// Minimalny ADR na wzór prawdziwych (nagłówek + sekcja alternatyw).
function adrFile({ status = 'Zatwierdzony', date = '2026-10-11', alternatives = true } = {}) {
  return [
    '# ADR-0001: Test',
    '',
    `- **Status:** ${status}`,
    `- **Data:** ${date}`,
    '',
    '## Kontekst',
    '',
    'Test.',
    '',
    ...(alternatives ? ['## Rozważone alternatywy', '', 'Odrzucono X, bo Y.', ''] : []),
  ].join('\n')
}

function readmeFile(indexRows: string, errataRows = '| ADR-0001 | §1 | `X-99` | B-01 | test |') {
  return [
    '# Architecture Decision Records (ADR)',
    '',
    '## Indeks',
    '',
    '| Nr | Tytuł | Status | Data |',
    '| --- | --- | --- | --- |',
    '| [0000](0000-szablon.md) | Szablon ADR | — | — |',
    ...indexRows.split('\n'),
    '',
    '## Errata: odwołania do zadań (stan na 2026-10-25)',
    '',
    '| ADR | Miejsce w ADR | Nieaktualne odwołanie | Aktualny stan | Wyjaśnienie |',
    '| --- | --- | --- | --- | --- |',
    ...errataRows.split('\n'),
    '',
    '## Kandydaci na nowe ADR-y',
    '',
    '| Temat | Dlaczego wymaga decyzji | Zadanie/blokada | Właściciel |',
    '| --- | --- | --- | --- |',
    '| Test | Test | B-01 | test |',
    '',
  ].join('\n')
}

const EPIKI = ['# Epiki', '', '## B-01 — Test', '', 'Test.', ''].join('\n')

// Stawia minimalny root: docs/adr + docs/backlog/epiki.
function makeRoot({ adr = '0001-test.md', adrContent = adrFile(), index = '| [0001](0001-test.md) | Test | Zatwierdzony | 2026-10-11 |', epiki = EPIKI } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'adr-index-'))
  mkdirSync(join(root, 'docs', 'adr'), { recursive: true })
  mkdirSync(join(root, 'docs', 'backlog', 'epiki'), { recursive: true })
  writeFileSync(join(root, 'docs', 'adr', 'README.md'), readmeFile(index))
  if (adr) writeFileSync(join(root, 'docs', 'adr', adr), adrContent)
  writeFileSync(join(root, 'docs', 'backlog', 'epiki', 'E-test.md'), epiki)
  return root
}

describe('checkAdrIndex', () => {
  it('(a) plik ADR bez wiersza w indeksie → kod 1', () => {
    const root = makeRoot({})
    writeFileSync(join(root, 'docs', 'adr', '0002-extra.md'), adrFile())
    const { code, issues } = checkAdrIndex({ root })
    expect(code).toBe(1)
    expect(issues.some((i) => i.includes('brak wiersza w indeksie'))).toBe(true)
  })

  it('(b) wiersz wskazujący nieistniejący plik → kod 1', () => {
    const root = makeRoot({ adr: null as unknown as string })
    const { code, issues } = checkAdrIndex({ root })
    expect(code).toBe(1)
    expect(issues.some((i) => i.includes('wskazuje nieistniejący plik'))).toBe(true)
  })

  it('(c) status spoza zbioru → kod 1', () => {
    const root = makeRoot({ index: '| [0001](0001-test.md) | Test | Prawie gotowy | 2026-10-11 |' })
    const { code, issues } = checkAdrIndex({ root })
    expect(code).toBe(1)
    expect(issues.some((i) => i.includes('status spoza zbioru'))).toBe(true)
  })

  it('(d) ADR bez sekcji „Rozważone alternatywy" → kod 1', () => {
    const root = makeRoot({ adrContent: adrFile({ alternatives: false }) })
    const { code, issues } = checkAdrIndex({ root })
    expect(code).toBe(1)
    expect(issues.some((i) => i.includes('brak sekcji "Rozważone alternatywy"'))).toBe(true)
  })

  it('(e) poprawny indeks → kod 0', () => {
    const root = makeRoot({})
    const { code, issues, adrCount } = checkAdrIndex({ root })
    expect(issues).toEqual([])
    expect(adrCount).toBe(1)
    expect(code).toBe(0)
  })

  it('errata ze wskazaniem nieistniejącego zadania → kod 1', () => {
    const root = mkdtempSync(join(tmpdir(), 'adr-index-'))
    mkdirSync(join(root, 'docs', 'adr'), { recursive: true })
    mkdirSync(join(root, 'docs', 'backlog', 'epiki'), { recursive: true })
    writeFileSync(join(root, 'docs', 'adr', 'README.md'), readmeFile('| [0001](0001-test.md) | Test | Zatwierdzony | 2026-10-11 |', '| ADR-0001 | §1 | `X-99` | B-99 | test |'))
    writeFileSync(join(root, 'docs', 'adr', '0001-test.md'), adrFile())
    writeFileSync(join(root, 'docs', 'backlog', 'epiki', 'E-test.md'), EPIKI)
    const { code, issues } = checkAdrIndex({ root })
    expect(code).toBe(1)
    expect(issues.some((i) => i.includes('nieistniejące zadanie B-99'))).toBe(true)
  })
})

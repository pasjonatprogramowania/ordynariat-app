import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkImages, checkPlainPolish } from '../../../scripts/check-plain-polish.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..')

let tmp = ''

afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = ''
})

function makeRoot() {
  tmp = mkdtempSync(join(tmpdir(), 'check-plain-polish-'))
  mkdirSync(join(tmp, 'obrazy'), { recursive: true })
  return tmp
}

function writeLocale(root, values = {}) {
  const file = join(root, 'pl.json')
  writeFileSync(file, JSON.stringify({ test: { ok: 'Zapisz', ...values } }))
  return file
}

function goodDoc() {
  return [
    '# Tytuł',
    '',
    'Krótki opis przewodnika.',
    '',
    '## 9. Przed wyjazdem',
    '',
    '- Wydrukuj listę uczestników.',
    '- Sprawdź telefony kontaktowe.',
    '',
    '## Słowniczek',
    '',
    '| Trudne słowo | Co to znaczy po ludzku |',
    '| --- | --- |',
    ...Array.from({ length: 15 }, (_, i) => `| słowo${i + 1} | wyjaśnienie ${i + 1} |`),
    '',
  ].join('\n')
}

describe('checkPlainPolish', () => {
  it('słowo "endpoint" poza słowniczkiem daje kod 1', () => {
    const root = makeRoot()
    const doc = join(root, 'doc.md')
    const locale = writeLocale(root)
    writeFileSync(
      doc,
      goodDoc().replace('## Słowniczek', 'Użyj nowy endpoint do listy.\n\n## Słowniczek'),
    )
    const { exitCode, issues } = checkPlainPolish({
      docFile: doc,
      localeFile: locale,
      imagesDir: join(root, 'obrazy'),
      root,
    })
    expect(exitCode).toBe(1)
    expect(issues.some((i) => i.message.includes('zakazane słowo "endpoint"'))).toBe(true)
  })

  it('zdanie z 25 słowami daje kod 1', () => {
    const root = makeRoot()
    const doc = join(root, 'doc.md')
    const locale = writeLocale(root)
    const long = Array.from({ length: 25 }, (_, i) => `słowo${i + 1}`).join(' ')
    writeFileSync(doc, goodDoc().replace('## Słowniczek', `${long}.\n\n## Słowniczek`))
    const { exitCode, issues } = checkPlainPolish({
      docFile: doc,
      localeFile: locale,
      imagesDir: join(root, 'obrazy'),
      root,
    })
    expect(exitCode).toBe(1)
    expect(issues.some((i) => i.message.includes('25 słów'))).toBe(true)
  })

  it('słowniczek z 10 pozycjami daje kod 1', () => {
    const root = makeRoot()
    const doc = join(root, 'doc.md')
    const locale = writeLocale(root)
    const lines = [
      '# Tytuł',
      '',
      'Krótki opis.',
      '',
      '## Słowniczek',
      '',
      '| Trudne słowo | Co to znaczy po ludzku |',
      '| --- | --- |',
      ...Array.from({ length: 10 }, (_, i) => `| słowo${i + 1} | wyjaśnienie ${i + 1} |`),
      '',
    ].join('\n')
    writeFileSync(doc, lines)
    const { exitCode } = checkPlainPolish({
      docFile: doc,
      localeFile: locale,
      imagesDir: join(root, 'obrazy'),
      root,
    })
    expect(exitCode).toBe(1)
  })

  it('odwołanie do nieistniejącej etykiety daje kod 1', () => {
    const root = makeRoot()
    const doc = join(root, 'doc.md')
    const locale = writeLocale(root)
    writeFileSync(doc, `${goodDoc()}\nNaciśnij „Magiczny" (ekran: „Panel" → przycisk „Magiczny").\n`)
    const { exitCode, issues } = checkPlainPolish({
      docFile: doc,
      localeFile: locale,
      imagesDir: join(root, 'obrazy'),
      root,
    })
    expect(exitCode).toBe(1)
    expect(issues.some((i) => i.message.includes('nie istnieje w pl.json'))).toBe(true)
  })

  it('poprawny tekst daje kod 0', () => {
    const root = makeRoot()
    const doc = join(root, 'doc.md')
    const locale = writeLocale(root, { send: 'Wyślij kod' })
    writeFileSync(
      doc,
      `${goodDoc()}\nNaciśnij „Wyślij kod" (ekran: „Panel" → przycisk „Wyślij kod").\n`,
    )
    const { exitCode, issues } = checkPlainPolish({
      docFile: doc,
      localeFile: locale,
      imagesDir: join(root, 'obrazy'),
      root,
    })
    expect(issues).toEqual([])
    expect(exitCode).toBe(0)
  })

  it('punkt listy kontrolnej bez czasownika daje kod 1', () => {
    const root = makeRoot()
    const doc = join(root, 'doc.md')
    const locale = writeLocale(root)
    const lines = goodDoc().replace('- Sprawdź telefony kontaktowe.', '- Może sprawdź telefony.')
    writeFileSync(doc, lines)
    const { exitCode } = checkPlainPolish({
      docFile: doc,
      localeFile: locale,
      imagesDir: join(root, 'obrazy'),
      root,
    })
    expect(exitCode).toBe(1)
  })

  it('higiena: e-mail spoza example.com w obrazku daje naruszenie', () => {
    const root = makeRoot()
    const dir = join(root, 'obrazy')
    writeFileSync(join(dir, 'a.svg'), '<svg><text>jan@zwykla-poczta.pl</text></svg>')
    const issues = checkImages({ imagesDir: dir, docText: '', root })
    expect(issues.length).toBeGreaterThan(0)
  })

  it('higiena: prawdziwe obrazki przewodnika są czyste', () => {
    const issues = checkImages({
      imagesDir: join(REPO_ROOT, 'docs', 'przewodnik-organizatora', 'obrazy'),
      docText: '',
      root: REPO_ROOT,
    })
    expect(issues).toEqual([])
  })
})

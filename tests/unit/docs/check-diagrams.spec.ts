// Testy walidacji diagramów Mermaid (N-03). Fixture'y w mkdtempSync,
// zero zależności od Dockera — czysta walidacja tekstowa.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkDiagrams } from '../../../scripts/check-diagrams.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..', '..')
const REAL_FILE = join(ROOT, 'docs', 'architecture', 'README.md')
const REAL_MODEL = join(ROOT, 'docs', 'architecture', 'model-danych.md')

const MODEL = `# Model
### 3.1 \`users\`
### 3.4 \`participants\`
`

function setup(doc: string) {
  const dir = mkdtempSync(join(tmpdir(), 'diagrams-'))
  const modelFile = join(dir, 'model.md')
  const file = join(dir, 'doc.md')
  writeFileSync(modelFile, MODEL)
  writeFileSync(file, doc)
  return { file, modelFile }
}

const VERIFY = '<!-- zweryfikowano: 2026-10-25 · abc1234 · źródło: model -->\n\nŹródło prawdy: model.\n\n'

describe('checkDiagrams', () => {
  it('(a) polska nazwa kolekcji `uczestnicy` → 1 błąd', () => {
    const { file, modelFile } = setup(
      `${VERIFY}\n\`\`\`mermaid\nflowchart TB\n  uczestnicy-->users\n\`\`\`\n`,
    )
    const { errors } = checkDiagrams({ file, modelFile })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('uczestnicy')
  })

  it('(b) diagram bez komentarza weryfikacji → 1 błąd', () => {
    const { file, modelFile } = setup('```mermaid\nflowchart TB\n  web-->api\n```\n')
    const { errors } = checkDiagrams({ file, modelFile })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('zweryfikowano')
  })

  it('(c) nieznane słowo kluczowe mermaid → 1 błąd', () => {
    const { file, modelFile } = setup(`${VERIFY}\n\`\`\`mermaid\nmindmap\n  root((temat))\n\`\`\`\n`)
    const { errors } = checkDiagrams({ file, modelFile })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('musi zaczynać się')
  })

  it('(d) poprawny zestaw diagramów → 0 błędów', () => {
    const { file, modelFile } = setup(
      `${VERIFY}\n\`\`\`mermaid\nflowchart TB\n  web-->api\n  api-->participants\n\`\`\`\n`,
    )
    const { errors, warnings, diagramCount } = checkDiagrams({ file, modelFile })
    expect(errors).toHaveLength(0)
    expect(warnings).toHaveLength(0)
    expect(diagramCount).toBe(1)
  })

  it('(e) kompletność: README ma >=5 bloków, trzy poziomy i dwa diagramy sekwencji', () => {
    const { errors, diagramCount, collectionCount } = checkDiagrams({
      file: REAL_FILE,
      modelFile: REAL_MODEL,
    })
    expect(errors).toHaveLength(0)
    expect(diagramCount).toBeGreaterThanOrEqual(5)
    expect(collectionCount).toBeGreaterThanOrEqual(14)
    const text = readFileSync(REAL_FILE, 'utf8')
    for (const heading of ['Poziom 1', 'Poziom 2', 'Poziom 3', 'Logowanie OTP', 'Zapis offline']) {
      expect(text).toContain(heading)
    }
    const seqCount = (text.match(/sequenceDiagram/g) ?? []).length
    expect(seqCount).toBeGreaterThanOrEqual(2)
  })
})

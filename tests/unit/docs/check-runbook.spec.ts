// Testy kontroli runbooka operacyjnego (N-06). Fixture'y w mkdtempSync,
// zero zależności od Dockera — czysta walidacja tekstowa.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkRunbook } from '../../../scripts/check-runbook.mjs'

const FRESH = '> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system'
const STALE = '> Zweryfikowano: 2020-01-01 · abc1234 · utrzymujący system'

function setup(doc: string) {
  const dir = mkdtempSync(join(tmpdir(), 'runbook-'))
  const file = join(dir, 'operacje.md')
  writeFileSync(file, doc)
  return { file, root: dir }
}

const MONITORING_OK = `## 5. Monitoring\n\n${FRESH}\n\n| Alert | Próg | Narzędzie | Odbiorca (rola i kanał) | Czas reakcji | Procedura |\n| --- | --- | --- | --- | --- | --- |\n| Dostępność | 2 próby | uptime | utrzymujący system, telefon (§ 10) | 15 min | § 11 |\n`

describe('checkRunbook', () => {
  it('(a) sekcja bez znacznika weryfikacji → 1', () => {
    const { file, root } = setup('## 2. Wdrożenie\n\nJakiś opis bez znacznika.\n')
    const { errors } = checkRunbook({ file, root })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('brak znacznika weryfikacji')
  })

  it('(b) alert bez odbiorcy → 1', () => {
    const doc =
      `## 5. Monitoring\n\n${FRESH}\n\n` +
      '| Alert | Próg | Narzędzie | Odbiorca (rola i kanał) | Czas reakcji | Procedura |\n' +
      '| --- | --- | --- | --- | --- | --- |\n' +
      '| Dostępność | 2 próby | uptime | — | 15 min | § 11 |\n'
    const { file, root } = setup(doc)
    const { errors } = checkRunbook({ file, root })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('alert bez odbiorcy')
  })

  it('(c) nieistniejący skrypt bez [PLANOWANE] → 1', () => {
    const doc = `## 2. Wdrożenie\n\n${FRESH}\n\n\`infra/scripts/backup.sh\` robi backup.\n`
    const { file, root } = setup(doc)
    const { errors } = checkRunbook({ file, root })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('backup.sh')
  })

  it('(d) znacznik starszy niż 12 miesięcy → ostrzeżenie, kod 0', () => {
    const { file, root } = setup(`## 2. Wdrożenie\n\n${STALE}\n\nOpis.\n`)
    const { errors, warnings } = checkRunbook({ file, root })
    expect(errors).toHaveLength(0)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch('starszy niż 12 miesięcy')
  })

  it('(e) kompletny runbook → 0', () => {
    const doc =
      `## 2. Wdrożenie\n\n${FRESH}\n\n\`infra/scripts/backup.sh\` [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)\n\n` +
      MONITORING_OK
    const { file, root } = setup(doc)
    const { errors, warnings, procedureCount } = checkRunbook({ file, root })
    expect(errors).toHaveLength(0)
    expect(warnings).toHaveLength(0)
    expect(procedureCount).toBe(2)
  })
})

import { describe, expect, it } from 'vitest'
import { parseCommits, renderDraft } from '../../../scripts/changelog.mjs'

const LOG = [
  'aaa1111|feat(web): lista pieśni offline (E4-01)|',
  'bbb2222|fix(api): limit OTP per IP (B-02)|',
  'ccc3333|perf(web): leniwe ładowanie banerów|',
].join('\n')

describe('parseCommits', () => {
  it('feat trafia do Dodane, fix do Poprawione, perf do Wydajność', () => {
    const sections = parseCommits(LOG)
    expect(sections.added).toHaveLength(1)
    expect(sections.fixed).toHaveLength(1)
    expect(sections.performance).toHaveLength(1)
    const draft = renderDraft(sections, '0.2.0', '2026-11-02')
    expect(draft).toContain('### Dodane')
    expect(draft).toContain('### Poprawione')
    expect(draft).toContain('### Wydajność')
  })

  it('commit z BREAKING CHANGE w stopce trafia do Zmian niekompatybilnych', () => {
    const sections = parseCommits('ddd4444|feat(api): nowy kształt odpowiedzi|BREAKING CHANGE: stare pole usunięte')
    expect(sections.breaking).toHaveLength(1)
    const draft = renderDraft(sections, '0.2.0', '2026-11-02')
    expect(draft).toContain('### Zmiany niekompatybilne')
  })

  it('commit o nieznanym typie (wip) jest pomijany i zgłaszany jako ostrzeżenie', () => {
    const sections = parseCommits(`fff0001|wip: robocze|\n${LOG}`)
    expect(sections.warnings).toHaveLength(1)
    expect(sections.warnings[0]).toContain('wip')
    expect([...sections.added, ...sections.fixed, ...sections.performance]).toHaveLength(3)
  })

  it('commit bez numeru zadania dostaje znacznik [brak ID]', () => {
    const sections = parseCommits('eee5555|fix(web): poprawka literówki|')
    expect(sections.fixed).toHaveLength(1)
    expect(sections.fixed[0]).toContain('[brak ID]')
  })
})

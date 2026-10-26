import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkAgentsDocs } from '../../../scripts/check-agents-docs.mjs'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const GUIDE_REL = 'docs/agents-przewodnik.md'

function makeRoot({ agents, guide }) {
  const root = mkdtempSync(join(tmpdir(), 'agents-docs-'))
  mkdirSync(join(root, 'docs'), { recursive: true })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'AGENTS.md'), agents)
  writeFileSync(join(root, GUIDE_REL), guide)
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { test: 'x', 'test:unit': 'y', lint: 'z' } }),
  )
  return root
}

const AGENTS_FIXTURE = [
  '## 1. Zasady',
  '',
  'Słowa kontrolne alfa beta gamma delta epsilon zeta eta theta jota kappa lambda my ny ksy omikron pi ro sigma tau ypsilon fi chi psi omega oraz dodatek pierwszy drugi trzeci czwarty piąty szósty siódmy ósmy dziewiąty dziesiąty.',
  '',
  '### 1.1 Podsekcja',
  '',
  'Treść podsekcji o zakresach zapisu i pracy równoległej agentów.',
  '',
].join('\n')

describe('check-agents-docs', () => {
  it('(a) odwołanie AGENTS.md § 99 zgłasza 1 naruszenie', () => {
    const root = makeRoot({
      agents: AGENTS_FIXTURE,
      guide: 'Patrz AGENTS.md § 99 po szczegóły.\n',
    })
    const { issues } = checkAgentsDocs({ root })
    expect(issues).toHaveLength(1)
    expect(issues[0].message).toMatch(/nieistniejącej sekcji/)
  })

  it('(b) 30 słów skopiowanych z AGENTS.md zgłasza 1 naruszenie', () => {
    const copied = AGENTS_FIXTURE.split('\n')[2]
    expect(copied.split(' ').length).toBeGreaterThanOrEqual(30)
    const root = makeRoot({
      agents: AGENTS_FIXTURE,
      guide: `Wstęp AGENTS.md § 1.\n\n${copied}\n`,
    })
    const { issues } = checkAgentsDocs({ root })
    expect(issues).toHaveLength(1)
    expect(issues[0].message).toMatch(/skopiowanych/)
  })

  it('(c) 20 wspólnych słów nie zgłasza naruszenia', () => {
    const words = AGENTS_FIXTURE.split('\n')[2].split(' ').slice(0, 20).join(' ')
    expect(words.split(' ').length).toBe(20)
    const root = makeRoot({
      agents: AGENTS_FIXTURE,
      guide: `Wstęp AGENTS.md § 1.\n\n${words} i własne zakończenie zdania.\n`,
    })
    const { issues } = checkAgentsDocs({ root })
    expect(issues).toHaveLength(0)
  })

  it('(d) link do nieistniejącego pliku zgłasza 1 naruszenie', () => {
    const root = makeRoot({
      agents: AGENTS_FIXTURE,
      guide: 'Patrz AGENTS.md § 1 oraz [nie ma](nie-istnieje-tutaj.md).\n',
    })
    const { issues } = checkAgentsDocs({ root })
    expect(issues).toHaveLength(1)
    expect(issues[0].message).toMatch(/nieistniejącego pliku/)
  })

  it('kompletność: przewodnik ma wszystkie 8 nagłówków sekcji', () => {
    const guide = readFileSync(join(REPO_ROOT, GUIDE_REL), 'utf8')
    for (const h of [
      '## 1. Zanim zaczniesz',
      '## 2. Jak wygląda zadanie, które da się wykonać',
      '## 3. Zakres zapisu i praca równoległa',
      '## 4. Dowód zamiast zapewnienia',
      '## 5. Operacje na GitHubie',
      '## 6. Czego agent nie robi',
      '## 7. Przekazanie pracy',
      '## 8. Budżet kontekstu',
    ]) {
      expect(guide).toContain(h)
    }
  })
})

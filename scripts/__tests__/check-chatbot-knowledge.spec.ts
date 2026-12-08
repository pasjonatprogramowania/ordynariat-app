/**
 * Testy kontroli bazy wiedzy asystenta (#362): trasy z routera ↔ sekcje `route:`,
 * etykiety w cudzysłowie „…” ↔ pl.json. Fixtury w katalogach tymczasowych.
 */
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkChatbotKnowledge,
  KNOWLEDGE_FILE,
  LOCALE_FILE,
  ROOT,
  ROUTER_FILE,
} from '../check-chatbot-knowledge.mjs'

const ROUTER = `const routes = [
  { path: '/', redirect: '/plan' },
  {
    path: '/plan',
    name: 'plan',
    component: () => import('@/views/PlanView.vue'),
  },
  {
    path: '/plan/:slug',
    name: 'plan-event',
    component: () => import('@/views/PlanEventView.vue'),
    meta: { requiresAuth: true, knowledge: false },
  },
]
`

const LOCALE = JSON.stringify({
  nav: { plan: 'Plan' },
  offline: { empty: 'Otwórz pieśń i wybierz „Zapisz offline”.' },
})

/** Buduje tymczasowe repo z routerem, pl.json i bazą wiedzy (`md` = null → brak pliku). */
async function repoFixture({ router = ROUTER, md }: { router?: string; md: string | null }) {
  const root = await mkdtemp(path.join(tmpdir(), 'ordynariat-knowledge-'))
  await mkdir(path.join(root, 'apps/web/src/router'), { recursive: true })
  await mkdir(path.join(root, 'apps/web/src/locales'), { recursive: true })
  await mkdir(path.join(root, 'apps/web/src/features/assistant/knowledge'), { recursive: true })
  await writeFile(path.join(root, ROUTER_FILE), router)
  await writeFile(path.join(root, LOCALE_FILE), LOCALE)
  if (md !== null) await writeFile(path.join(root, KNOWLEDGE_FILE), md)
  return root
}

describe('checkChatbotKnowledge', () => {
  it('trasa bez sekcji → błąd wskazujący trasę i linię w routerze', async () => {
    const root = await repoFixture({ md: '# Baza wiedzy\n' })

    const { exitCode, issues } = await checkChatbotKnowledge({ root })

    expect(exitCode).toBe(1)
    expect(issues).toContainEqual(
      expect.objectContaining({ file: ROUTER_FILE, line: 4, problem: expect.stringContaining('/plan') }),
    )
  })

  it('sekcja z trasą, której nie ma w routerze → błąd na nagłówku sekcji', async () => {
    const md = [
      '# Baza wiedzy', // 1
      '', // 2
      '## Plan', // 3
      'route: /plan', // 4
      '', // 5
      'Otwórz zakładkę „Plan”.', // 6
      '', // 7
      '## Stara funkcja', // 8
      'route: /usunieta', // 9
      '',
    ].join('\n')
    const root = await repoFixture({ md })

    const { issues } = await checkChatbotKnowledge({ root })

    expect(issues).toEqual([
      expect.objectContaining({
        file: KNOWLEDGE_FILE,
        line: 8,
        problem: expect.stringContaining('/usunieta'),
      }),
    ])
  })

  it('trasa z knowledge: false nie wymaga sekcji; poprawna baza przechodzi', async () => {
    const md = '## Plan\nroute: /plan\n\nOtwórz zakładkę „Plan”.\n'
    const root = await repoFixture({ md })

    const result = await checkChatbotKnowledge({ root })

    expect(result).toEqual({ exitCode: 0, issues: [] })
  })

  it('etykieta spoza pl.json → błąd z numerem linii', async () => {
    const md = '## Plan\nroute: /plan\n\nKliknij „Plan”, potem „Nieistniejący przycisk”.\n'
    const root = await repoFixture({ md })

    const { exitCode, issues } = await checkChatbotKnowledge({ root })

    expect(exitCode).toBe(1)
    expect(issues).toEqual([
      expect.objectContaining({
        file: KNOWLEDGE_FILE,
        line: 4,
        problem: expect.stringContaining('Nieistniejący przycisk'),
      }),
    ])
  })

  it('etykieta cytowana z pl.json (także wewnątrz zdania) przechodzi', async () => {
    const md = '## Plan\nroute: /plan\n\nWybierz „Zapisz offline”.\n'
    const root = await repoFixture({ md })

    const { issues } = await checkChatbotKnowledge({ root })

    expect(issues).toEqual([])
  })

  it('brak pliku bazy wiedzy → błąd „brak pliku”', async () => {
    const root = await repoFixture({ md: null })

    const { exitCode, issues } = await checkChatbotKnowledge({ root })

    expect(exitCode).toBe(1)
    expect(issues).toEqual([expect.objectContaining({ file: KNOWLEDGE_FILE, problem: 'brak pliku' })])
  })

  it('router bez żadnej trasy → błąd (kontrola nie może przejść na pusto)', async () => {
    const root = await repoFixture({ router: 'export const routes = []\n', md: '## Plan\nroute: /plan\n' })

    const { exitCode, issues } = await checkChatbotKnowledge({ root })

    expect(exitCode).toBe(1)
    expect(issues).toContainEqual(
      expect.objectContaining({ file: ROUTER_FILE, problem: expect.stringContaining('trasy') }),
    )
  })

  it('aktualna baza wiedzy w repozytorium przechodzi kontrolę', async () => {
    const { issues } = await checkChatbotKnowledge({ root: ROOT })

    expect(issues).toEqual([])
  })
})

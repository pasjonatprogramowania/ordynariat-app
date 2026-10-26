/**
 * Testy bramki pokrycia (T-15): progi 70/70/70/60, brak pliku = błąd.
 * Raporty budujemy w katalogach tymczasowych (os.tmpdir) — nic nie piszemy do repo.
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkCoverage } from '../check-coverage.mjs'

/** Buduje wpis coverage-summary.json o zadanym procencie dla każdej miary. */
function wpis(procent) {
  const miara = { total: 100, covered: procent, skipped: 0, pct: procent }
  return { lines: { ...miara }, functions: { ...miara }, statements: { ...miara }, branches: { ...miara } }
}

async function korzenZTymczasowymRaportem(procent) {
  const root = await mkdtemp(path.join(tmpdir(), 'ordynariat-coverage-'))
  const plik = path.join(root, 'coverage', 'coverage-summary.json')
  await mkdir(path.dirname(plik), { recursive: true })
  const kluczPliku = path.join(root, 'packages', 'shared', 'src', 'utils.ts')
  await writeFile(plik, JSON.stringify({ [kluczPliku]: wpis(procent), total: wpis(procent) }))
  return root
}

describe('checkCoverage', () => {
  it('65% linii w shared → błąd (poniżej progu 70)', async () => {
    const root = await korzenZTymczasowymRaportem(65)

    const { ok, wiersze } = await checkCoverage(root)

    expect(ok).toBe(false)
    expect(wiersze).toHaveLength(1)
    expect(wiersze[0]?.projekt).toBe('shared')
    expect(wiersze[0]?.status).toBe('NIEZDANE')
  })

  it('linie 65% przy reszcie miar 90% → błąd (decyduje najsłabsza miara)', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ordynariat-coverage-'))
    const plik = path.join(root, 'coverage', 'coverage-summary.json')
    await mkdir(path.dirname(plik), { recursive: true })
    const kluczPliku = path.join(root, 'packages', 'shared', 'src', 'utils.ts')
    const wpisMieszany = {
      lines: { total: 100, covered: 65, skipped: 0, pct: 65 },
      functions: { total: 100, covered: 90, skipped: 0, pct: 90 },
      statements: { total: 100, covered: 90, skipped: 0, pct: 90 },
      branches: { total: 100, covered: 90, skipped: 0, pct: 90 },
    }
    await writeFile(plik, JSON.stringify({ [kluczPliku]: wpisMieszany, total: wpisMieszany }))

    const { ok } = await checkCoverage(root)

    expect(ok).toBe(false)
  })

  it('72% we wszystkich miarach → OK', async () => {
    const root = await korzenZTymczasowymRaportem(72)

    const { ok, wiersze } = await checkCoverage(root)

    expect(ok).toBe(true)
    expect(wiersze[0]?.status).toBe('OK')
    expect(wiersze[0]?.lines).toBeCloseTo(72, 5)
  })

  it('brak pliku coverage → błąd (nie ciche przejście)', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ordynariat-coverage-'))

    const { ok, wiersze } = await checkCoverage(root)

    expect(ok).toBe(false)
    expect(wiersze[0]?.status).toBe('BLAD')
  })

  it('brak raportu api-hooks → pomijany bez błędu (opcjonalny)', async () => {
    const root = await korzenZTymczasowymRaportem(80)

    const { ok, wiersze } = await checkCoverage(root)

    expect(ok).toBe(true)
    expect(wiersze.some((w) => w.projekt === 'api-hooks')).toBe(false)
  })

  it('raport api-hooks poniżej progu → błąd (realny pomiar, nie udawany)', async () => {
    const root = await korzenZTymczasowymRaportem(80)
    const plikHooks = path.join(root, 'coverage', 'api-hooks', 'coverage-summary.json')
    await mkdir(path.dirname(plikHooks), { recursive: true })
    await writeFile(plikHooks, JSON.stringify({ 'hook.js': wpis(10), total: wpis(10) }))

    const { ok, wiersze } = await checkCoverage(root)

    expect(ok).toBe(false)
    expect(wiersze.some((w) => w.projekt === 'api-hooks' && w.status === 'NIEZDANE')).toBe(true)
  })
})

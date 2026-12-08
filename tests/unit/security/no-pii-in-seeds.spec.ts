/**
 * Skan danych osobowych i sekretów (T-14, AGENTS.md §5, ADR-0010 pkt 1).
 *
 * (a) Skan repozytorium zwraca zero trafień.
 * (b) PESEL z poprawną sumą kontrolną daje trafienie `pesel`.
 * (c) `jan.kowalski@gmail.com` daje trafienie `email`, `jan@example.com` nie.
 * (d) `sk-` + 40 znaków daje trafienie `secret`, samo `sk-` w komentarzu nie.
 *
 * Fikstury budujemy w katalogach tymczasowych (os.tmpdir) — nic nie piszemy
 * do repo. Przykładowy PESEL 44051401458 to kanoniczny fikcyjny numer
 * z sumą kontrolną (nie dane prawdziwej osoby).
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkSeeds } from '../../../scripts/check-seeds.mjs'

const ROOT = path.join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** Tymczasowy „korzeń repo" z jednym plikiem w skanowanej ścieżce. */
async function korzenZPlikiem(nazwa, tresc) {
  const root = await mkdtemp(path.join(tmpdir(), 'ordynariat-seeds-'))
  const plik = path.join(root, 'apps', 'api', 'seed', nazwa)
  await mkdir(path.dirname(plik), { recursive: true })
  await writeFile(plik, tresc)
  return root
}

describe('checkSeeds — brak danych osobowych i sekretów (T-14)', () => {
  // Skan całego repo na Windowsie trwa ~6 s (I/O), dłużej niż domyślne 5 s.
  // Limit nie zmienia asercji: nadal wymagamy zera trafień.
  it('(a) skan repozytorium zwraca zero trafień', async () => {
    await expect(checkSeeds(ROOT)).resolves.toEqual([])
  }, 15_000)

  it('(b) PESEL z poprawną sumą kontrolną daje trafienie pesel', async () => {
    const root = await korzenZPlikiem('uczestnik.json', '{"pesel": "44051401458"}')

    const trafienia = await checkSeeds(root)

    expect(trafienia).toHaveLength(1)
    expect(trafienia[0]?.kind).toBe('pesel')
    expect(trafienia[0]?.maskedValue).toBe('440***')
  })

  it('(c) gmail daje email, a example.com nie', async () => {
    const root = await korzenZPlikiem('kontakt.txt', 'jan.kowalski@gmail.com i jan@example.com')

    const trafienia = await checkSeeds(root)

    expect(trafienia).toHaveLength(1)
    expect(trafienia[0]?.kind).toBe('email')
    expect(trafienia[0]?.maskedValue).toBe('jan***')
  })

  it('(d) sk- z 40 znakami daje secret, samo sk- w komentarzu nie', async () => {
    const root = await korzenZPlikiem('klucz.txt', `token ${`sk-${'a'.repeat(40)}`} w kodzie`)

    const trafienia = await checkSeeds(root)
    expect(trafienia).toHaveLength(1)
    expect(trafienia[0]?.kind).toBe('secret')

    const czysty = await korzenZPlikiem('komentarz.txt', '// komentarz: sam prefiks sk- bez ładunku')
    await expect(checkSeeds(czysty)).resolves.toEqual([])
  })
})

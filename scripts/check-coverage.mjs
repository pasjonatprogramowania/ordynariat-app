#!/usr/bin/env node
/**
 * Bramka pokrycia kodu (T-15, ADR-0006 pkt 6).
 *
 * Vitest 5 scala coverage wszystkich projektów do jednego pliku
 * `coverage/coverage-summary.json` (jeden provider, jeden reportsDirectory),
 * więc próg dla `packages/shared` liczymy, filtrując wpisy po ścieżce.
 * Gdy istnieje raport per-projekt (`coverage/shared/coverage-summary.json`),
 * używamy go zamiast filtrowania (preferowany).
 *
 * Progi: linie 70, funkcje 70, instrukcje 70, gałęzie 60.
 * Raport `api-hooks` jest opcjonalny: sprawdzany tylko, gdy plik istnieje
 * (pokrycie apps/api/hooks nie jest mierzalne przez Vitest — kod działa
 * w JSVM PocketBase, więc pomiaru nie udajemy).
 *
 * Użycie: `node scripts/check-coverage.mjs [katalog-root]`
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

/** Progi T-15 (procenty). */
export const PROGI = { lines: 70, functions: 70, statements: 70, branches: 60 }

/**
 * Agreguje wpisy coverage-summary.json do procentów.
 * Zwraca null, gdy brak danych (pusty raport) — to błąd, nie 100%.
 */
function agreguj(wpisy) {
  const sumy = {
    lines: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 },
    statements: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
  }
  for (const wpis of wpisy) {
    for (const klucz of Object.keys(sumy)) {
      const miara = wpis?.[klucz]
      if (typeof miara?.covered === 'number' && typeof miara?.total === 'number') {
        sumy[klucz].covered += miara.covered
        sumy[klucz].total += miara.total
      }
    }
  }
  const razem = Object.values(sumy).reduce((acc, m) => acc + m.total, 0)
  if (razem === 0) return null
  const procent = (m) => (m.total === 0 ? 100 : (m.covered / m.total) * 100)
  return {
    lines: procent(sumy.lines),
    functions: procent(sumy.functions),
    statements: procent(sumy.statements),
    branches: procent(sumy.branches),
  }
}

async function wczytajJson(sciezka) {
  const tresc = await readFile(sciezka, 'utf-8')
  return JSON.parse(tresc)
}

/** Ścieżki absolutne w summary normalizujemy do uniksowych przed filtrowaniem. */
function normalizuj(sciezka) {
  return String(sciezka).replace(/\\/g, '/')
}

/**
 * Sprawdza bramkę pokrycia. Zwraca `{ ok, wiersze }`, gdzie wiersz to
 * `{ projekt, lines, functions, statements, branches, prog, status, uwaga }`.
 * Nie kończy procesu — robi to wrapper CLI na dole pliku.
 */
export async function checkCoverage(rootDir = ROOT) {
  const wiersze = []
  let ok = true
  const progTekst = `${PROGI.lines}/${PROGI.functions}/${PROGI.statements}/${PROGI.branches}`

  const raportPerProjekt = path.join(rootDir, 'coverage', 'shared', 'coverage-summary.json')
  const raportScalony = path.join(rootDir, 'coverage', 'coverage-summary.json')

  let wynikShared = null
  let zrodlo = null
  if (existsSync(raportPerProjekt)) {
    const podsumowanie = await wczytajJson(raportPerProjekt)
    const wpisy = Object.entries(podsumowanie)
      .filter(([klucz]) => klucz !== 'total')
      .map(([, wartosc]) => wartosc)
    wynikShared = agreguj(wpisy)
    zrodlo = 'coverage/shared/coverage-summary.json'
  } else if (existsSync(raportScalony)) {
    const podsumowanie = await wczytajJson(raportScalony)
    const wpisy = Object.entries(podsumowanie)
      .filter(([klucz]) => klucz !== 'total' && normalizuj(klucz).includes('packages/shared/src/'))
      .map(([, wartosc]) => wartosc)
    wynikShared = agreguj(wpisy)
    zrodlo = 'coverage/coverage-summary.json (wpisy packages/shared/src/)'
  }

  if (wynikShared === null) {
    ok = false
    wiersze.push({
      projekt: 'shared',
      lines: null,
      functions: null,
      statements: null,
      branches: null,
      prog: progTekst,
      status: 'BLAD',
      uwaga: `brak danych (oczekiwano ${zrodlo ?? 'coverage/shared/coverage-summary.json'})`,
    })
  } else {
    const zdane =
      wynikShared.lines >= PROGI.lines &&
      wynikShared.functions >= PROGI.functions &&
      wynikShared.statements >= PROGI.statements &&
      wynikShared.branches >= PROGI.branches
    if (!zdane) ok = false
    wiersze.push({
      projekt: 'shared',
      ...wynikShared,
      prog: progTekst,
      status: zdane ? 'OK' : 'NIEZDANE',
      uwaga: zrodlo,
    })
  }

  // api-hooks: tylko gdy plik istnieje, te same progi (realny pomiar, nie udawany).
  const raportHooks = path.join(rootDir, 'coverage', 'api-hooks', 'coverage-summary.json')
  if (existsSync(raportHooks)) {
    const podsumowanie = await wczytajJson(raportHooks)
    const wpisy = Object.entries(podsumowanie)
      .filter(([klucz]) => klucz !== 'total')
      .map(([, wartosc]) => wartosc)
    const wynik = agreguj(wpisy)
    if (wynik === null) {
      ok = false
      wiersze.push({
        projekt: 'api-hooks',
        lines: null,
        functions: null,
        statements: null,
        branches: null,
        prog: progTekst,
        status: 'BLAD',
        uwaga: 'coverage/api-hooks/coverage-summary.json (pusty raport)',
      })
    } else {
      const zdane =
        wynik.lines >= PROGI.lines &&
        wynik.functions >= PROGI.functions &&
        wynik.statements >= PROGI.statements &&
        wynik.branches >= PROGI.branches
      if (!zdane) ok = false
      wiersze.push({
        projekt: 'api-hooks',
        ...wynik,
        prog: progTekst,
        status: zdane ? 'OK' : 'NIEZDANE',
        uwaga: 'coverage/api-hooks/coverage-summary.json',
      })
    }
  }

  return { ok, wiersze }
}

function formatProcent(wartosc) {
  return wartosc === null || wartosc === undefined ? 'brak' : `${wartosc.toFixed(1)}%`
}

/** Wypisuje tabelę projekt → linie → próg (czytelna w CI i lokalnie). */
export function drukujTabele(wiersze) {
  console.log('Bramka pokrycia (T-15, progi: linie 70, funkcje 70, instrukcje 70, gałęzie 60):')
  console.log('projekt     | linie  | funkcje | instrukcje | gałęzie | próg        | wynik')
  console.log('------------|--------|---------|------------|---------|-------------|--------')
  for (const w of wiersze) {
    console.log(
      `${w.projekt.padEnd(11)} | ${formatProcent(w.lines).padEnd(6)} | ${formatProcent(w.functions).padEnd(7)} | ${formatProcent(w.statements).padEnd(10)} | ${formatProcent(w.branches).padEnd(7)} | ${w.prog.padEnd(11)} | ${w.status}${w.uwaga ? ` (${w.uwaga})` : ''}`,
    )
  }
}

const uruchomioneJakoCli =
  process.argv[1] !== undefined &&
  normalizuj(path.resolve(process.argv[1])) === normalizuj(fileURLToPath(import.meta.url))

if (uruchomioneJakoCli) {
  const rootDir = process.argv[2] ? path.resolve(process.argv[2]) : ROOT
  const { ok, wiersze } = await checkCoverage(rootDir)
  drukujTabele(wiersze)
  if (!ok) {
    console.error('Bramka pokrycia NIEZDANA: uzupełnij testy packages/shared (albo sprawdź raport).')
    process.exit(1)
  }
}

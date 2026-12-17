/**
 * Regresja pokrycia akordów (issue #573): każdy akord występujący w katalogu
 * pieśni musi mieć diagram gitary i ukulele w tonacji oryginalnej oraz po
 * transpozycji ±2 półtonu. Test czyta pełny katalog, więc nowa pieśń z akordem
 * spoza słownika czerwienieje tutaj, a komunikat wskazuje pieśń i symbol.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHORD_DICTIONARY } from '@ordynariat/shared'
import { describeChord, transposeChord, ukuleleShape } from '@ordynariat/ui'

interface CatalogItem {
  item_type?: string
  slug: string
  lines?: Array<{ chords?: string }>
}

const CATALOGS = ['apps/api/content/catalog.json', 'apps/api/content/catalog.generated.json']
const TRANSPOSITIONS = [0, 2, -2] as const

/** Pełny katalog ma tysiące wersów - transpozycję liczymy raz na symbol i półtony. */
const transposedCache = new Map<string, string>()
const transposeCached = (symbol: string, semitones: number): string => {
  const key = `${symbol}|${semitones}`
  const cached = transposedCache.get(key)
  if (cached !== undefined) return cached
  const value = transposeChord(symbol, semitones) ?? symbol
  transposedCache.set(key, value)
  return value
}

/** Ścieżka działa i z korzenia repo, i z katalogu pakietu web (`npm run test -w`). */
const catalogPath = (relative: string): string =>
  [resolve(process.cwd(), relative), resolve(process.cwd(), '..', '..', relative)].find((path) =>
    existsSync(path),
  ) ?? resolve(process.cwd(), relative)

/**
 * Nazwy dostępne w słowniku diagramów gitarowych - dokładnie tak, jak buduje go
 * SongView: klucze `CHORD_DICTIONARY` plus ich znormalizowane odpowiedniki
 * (`e` → `Em`, `h` → `Bm`).
 */
const guitarNames = (): Set<string> => {
  const names = new Set<string>()
  for (const chord of Object.keys(CHORD_DICTIONARY)) {
    names.add(chord)
    const name = describeChord(chord)?.name
    if (name) names.add(name)
  }
  return names
}

describe('pokrycie diagramów akordów z katalogu pieśni', () => {
  for (const catalogFile of CATALOGS) {
    it(`${catalogFile}: każdy akord ma diagram gitary i ukulele w tonacji 0, +2 i -2`, () => {
      const catalog = JSON.parse(readFileSync(catalogPath(catalogFile), 'utf8')) as {
        items: CatalogItem[]
      }
      const songs = catalog.items.filter((item) => item.item_type === 'song')
      const guitar = guitarNames()
      const allSymbols = new Set<string>()
      const missing: string[] = []

      for (const song of songs) {
        for (const line of song.lines ?? []) {
          for (const symbol of String(line.chords ?? '')
            .split(/\s+/)
            .filter(Boolean)) {
            allSymbols.add(symbol)
            for (const semitones of TRANSPOSITIONS) {
              const name = transposeCached(symbol, semitones)
              const guitarOk = guitar.has(name)
              const ukuleleOk = ukuleleShape(name) !== null
              if (!guitarOk || !ukuleleOk) {
                const missingParts = [guitarOk ? '' : 'gitara', ukuleleOk ? '' : 'ukulele'].filter(Boolean)
                missing.push(
                  `${song.slug}: "${symbol}" ${semitones >= 0 ? '+' : ''}${semitones} → "${name}" (brak: ${missingParts.join(', ')})`,
                )
              }
            }
          }
        }
      }

      process.stdout.write(
        `[#573] ${catalogFile}: ${songs.length} pieśni, ${allSymbols.size} unikalnych akordów źródłowych, ${missing.length} braków\n`,
      )
      expect(missing.slice(0, 50), missing.join('\n')).toEqual([])
    })
  }
})

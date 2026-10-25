/**
 * Walidacja akordów pieśni (E3-08) - ten sam niezmiennik, który w prototypie
 * pilnował skrypt `check-chords.mjs`: każdy symbol musi istnieć w słowniku.
 *
 * Funkcja jest czysta i przyjmuje słownik jako parametr, żeby nie wiązać
 * pakietu z konkretnym plikiem danych.
 */
import type { ChordDictionary } from '../chords.js'
import { CHORD_DICTIONARY } from '../chords.js'

export interface ValidationIssue {
  /** Numer wiersza liczony od 1; `null` dla problemu całej pieśni. */
  readonly line: number | null
  readonly field: string
  readonly messageKey: string
}

interface SongLines {
  readonly lines: ReadonlyArray<{ readonly text: string; readonly chords: string }>
}

/** Rozbija pole akordów na symbole - spacje i tabulatory, puste pomijane. */
export const chordSymbols = (chords: string): string[] =>
  chords
    .split(/\s+/)
    .map((symbol) => symbol.trim())
    .filter(Boolean)

/**
 * Zwraca listę problemów; pusta tablica oznacza pieśń poprawną.
 * Wiersz bez akordów jest poprawny (część recytowana).
 */
export const validateSongChords = (
  song: SongLines,
  dictionary: ChordDictionary = CHORD_DICTIONARY,
): ValidationIssue[] => {
  const issues: ValidationIssue[] = []
  song.lines.forEach((line, index) => {
    for (const symbol of chordSymbols(line.chords)) {
      if (!(symbol in dictionary)) {
        issues.push({
          line: index + 1,
          field: `lines.${index}.chords`,
          messageKey: 'validation.chord.unknown',
        })
      }
    }
  })
  return issues
}

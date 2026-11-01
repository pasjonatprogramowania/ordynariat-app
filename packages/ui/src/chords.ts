/**
 * Polska notacja akordów (np. `e`, `a`, `cis`, `H7`) → symbole zrozumiałe dla
 * `chord-symbol`, wraz z opisem nut do zagrania.
 *
 * Małe litery w polskich śpiewnikach oznaczają akordy molowe (`e` = Em),
 * `h` = B naturalne, `b` = B bemole. `chord-symbol` oczekuje wielkich liter
 * i notacji niemieckiej/angielskiej, więc normalizujemy wejście.
 */
import { chordParserFactory, chordRendererFactory } from 'chord-symbol'

const ROOTS: Readonly<Record<string, string>> = {
  c: 'C',
  cis: 'C#',
  des: 'Db',
  d: 'D',
  dis: 'D#',
  es: 'Eb',
  e: 'E',
  f: 'F',
  fis: 'F#',
  ges: 'Gb',
  g: 'G',
  gis: 'G#',
  as: 'Ab',
  a: 'A',
  ais: 'A#',
  b: 'Bb',
  h: 'B',
}

const ROOT_PATTERN = /^([a-h](?:is|es)?)(.*)$/i

const parseChord = chordParserFactory({ notationSystems: ['german', 'english'] })
const renderChord = chordRendererFactory({ useShortNamings: true })

/**
 * Normalizuje pojedynczy symbol akordu z polskiej notacji.
 * Zwraca `null`, gdy ciąg nie wygląda na akord (np. `G4-3`, `/2x`).
 */
export const normalizePolishChord = (input: string): string | null => {
  const symbol = input.trim()
  if (!symbol) return null
  const match = ROOT_PATTERN.exec(symbol)
  if (!match) return null
  const [, rawRoot, rest = ''] = match
  if (!rawRoot) return null
  // Wielkie `B` w źródłach śpiewnika oznacza B-dur (notacja angielska),
  // a nie B-bemol z klasycznej notacji polskiej. `H`/`h` zostają germańskie.
  const root = rawRoot === 'B' ? 'B' : ROOTS[rawRoot.toLowerCase()]
  if (!root) return null
  // Mała litera oznacza akord molowy (`e` = Em, `h` = Bm, `a` = Am).
  const isMinor = rawRoot === rawRoot.toLowerCase()
  const suffix = rest.trim()
  if (isMinor && !/^m(?!aj)/i.test(suffix.replace(/^\s+/, ''))) return `${root}m${suffix}`
  return `${root}${suffix}`
}

export interface ChordDescription {
  /** Znormalizowana nazwa, np. `Em`, `B7`. */
  name: string
  /** Nuty składowe, np. `['E', 'G', 'B']`. */
  notes: string[]
}

/** Opis akordu do wyświetlenia; `null` dla nieparsowalnych oznaczeń. */
export const describeChord = (input: string): ChordDescription | null => {
  const normalized = normalizePolishChord(input)
  if (!normalized) return null
  const chord = parseChord(normalized)
  if ('error' in chord) return null
  const rendered = renderChord(chord)
  if (!rendered) return null
  return { name: rendered, notes: chord.normalized?.notes ?? [] }
}

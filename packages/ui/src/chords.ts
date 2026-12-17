/**
 * Polska notacja akordów (np. `e`, `a`, `cis`, `H7`) → symbole zrozumiałe dla
 * `chord-symbol`, wraz z opisem nut do zagrania.
 *
 * Małe litery w polskich śpiewnikach oznaczają akordy molowe (`e` = Em),
 * `h` = B naturalne, `b` = B bemole. `chord-symbol` oczekuje wielkich liter
 * i notacji niemieckiej/angielskiej, więc normalizujemy wejście.
 */
import { chordParserFactory, chordRendererFactory } from 'chord-symbol'
import type { Barre, Finger } from 'svguitar'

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

/** Renderery per półton - `chord-symbol` tworzy je raz na transpozycję. */
const renderers = new Map<number, ReturnType<typeof chordRendererFactory>>()

const rendererFor = (semitones: number): ReturnType<typeof chordRendererFactory> => {
  let renderer = renderers.get(semitones)
  if (!renderer) {
    renderer = chordRendererFactory({
      useShortNamings: true,
      transposeValue: semitones,
      accidental: 'sharp',
    })
    renderers.set(semitones, renderer)
  }
  return renderer
}

/** Transponuje akord o podaną liczbę półtonów; `null` dla nieparsowalnego wejścia. */
export const transposeChord = (input: string, semitones: number): string | null => {
  const normalized = normalizePolishChord(input)
  if (!normalized) return null
  const chord = parseChord(normalized)
  if ('error' in chord) return null
  return rendererFor(semitones)(chord) || null
}

export interface FretWindow {
  fingers: Finger[]
  barres: Barre[]
  /** Pierwszy próg widoczny na diagramie (etykieta `svguitar`). */
  position: number
}

/**
 * `svguitar` liczy progi palców i barré od pierwszego progu okna, a `position`
 * tylko podpisuje diagram. Chwyt sięgający dalej niż `frets` przesuwamy więc tak,
 * by okno zaczynało się od najniższego użytego progu (#573: C#, G#, D# rysowały
 * pustą siatkę). Struny puste (0) i wyciszone (x) zostają bez zmian.
 */
export const fitFretWindow = (fingers: Finger[], barres: Barre[], frets: number): FretWindow => {
  const used = [
    ...fingers
      .map((finger) => finger[1])
      .filter((fret): fret is number => typeof fret === 'number' && fret > 0),
    ...barres.map((barre) => barre.fret),
  ]
  if (!used.length || Math.max(...used) <= frets) return { fingers, barres, position: 1 }
  const position = Math.min(...used)
  const shift = (fret: number): number => fret - position + 1
  return {
    fingers: fingers.map((finger): Finger => {
      const [string, fret, options] = finger
      if (typeof fret !== 'number' || fret <= 0) return finger
      return options === undefined ? [string, shift(fret)] : [string, shift(fret), options]
    }),
    barres: barres.map((barre) => ({ ...barre, fret: shift(barre.fret) })),
    position,
  }
}

export interface UkuleleShape {
  /** Palce w formacie `svguitar`: [struna 1-4, próg]. */
  fingers: Finger[]
  barres: Barre[]
}

/** Chwyty ukulele GCEA zapisane od struny 4 (G) do 1 (A); `0` to struna otwarta. */
const ukulele = (shape: string): UkuleleShape => ({
  fingers: shape
    .split('')
    .map((fret, index): Finger | null => (Number(fret) > 0 ? [4 - index, Number(fret)] : null))
    .filter((finger): finger is Finger => finger !== null),
  barres: [],
})

const UKULELE_SHAPES: Readonly<Record<string, UkuleleShape>> = {
  D: ukulele('2220'),
  G: ukulele('0232'),
  A: ukulele('2100'),
  C: ukulele('0003'),
  Em: ukulele('0432'),
  E: ukulele('4442'),
  Am: ukulele('2000'),
  Dm: ukulele('2210'),
  Bm: ukulele('4222'),
  F: ukulele('2010'),
  B: ukulele('4322'),
  'F#': ukulele('3121'),
  Gb: ukulele('3121'),
  'C#': ukulele('1114'),
  'G#': ukulele('1343'),
  'A#': ukulele('3211'),
  'D#': ukulele('3331'),
  // Transponowane molle z katalogu pieśni (issue #573).
  'C#m': ukulele('1104'),
  'F#m': ukulele('2120'),
  Gm: ukulele('0231'),
  Cm: ukulele('0333'),
}

/** Chwyt ukulele dla akordu; `null`, gdy nie ma go w słowniku. */
export const ukuleleShape = (input: string): UkuleleShape | null => {
  const normalized = normalizePolishChord(input)
  if (!normalized) return null
  return UKULELE_SHAPES[normalized] ?? null
}

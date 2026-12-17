/**
 * Słownik akordów wspólny dla aplikacji pielgrzyma i panelu (F-16, E3-08).
 *
 * To dane wejściowe biblioteki `svguitar`, nie dane domenowe - dlatego słownik
 * żyje w kodzie, a nie w bazie. Dodanie akordu wymaga nowego wydania.
 * Format: `fingers` to pary [struna, próg]; `'x'` oznacza strunę martwą.
 */
export interface ChordBarre {
  readonly fromString: number
  readonly toString: number
  readonly fret: number
}

export interface ChordShape {
  readonly fingers: ReadonlyArray<readonly [number | string, number]>
  readonly barres: ReadonlyArray<ChordBarre>
}

export type ChordDictionary = Readonly<Record<string, ChordShape>>

export const CHORD_DICTIONARY: ChordDictionary = {
  D: {
    fingers: [
      [2, 3],
      [3, 2],
      [1, 2],
    ],
    barres: [],
  },
  G: {
    fingers: [
      [6, 3],
      [1, 3],
      [5, 2],
    ],
    barres: [],
  },
  A: {
    fingers: [
      [4, 2],
      [3, 2],
      [2, 2],
    ],
    barres: [],
  },
  C: {
    fingers: [
      [2, 1],
      [4, 2],
      [5, 3],
    ],
    barres: [],
  },
  e: {
    fingers: [
      [5, 2],
      [4, 2],
    ],
    barres: [],
  },
  E: {
    fingers: [
      [4, 2],
      [5, 2],
      [3, 1],
    ],
    barres: [],
  },
  a: {
    fingers: [
      [2, 1],
      [4, 2],
      [3, 2],
    ],
    barres: [],
  },
  d: {
    fingers: [
      [3, 2],
      [1, 2],
      [2, 3],
    ],
    barres: [],
  },
  h: {
    fingers: [
      [4, 4],
      [3, 4],
      [2, 4],
    ],
    barres: [{ fromString: 4, toString: 2, fret: 4 }],
  },
  F: {
    fingers: [
      [4, 3],
      [3, 2],
      [2, 1],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 1 }],
  },
  B: {
    fingers: [
      [4, 4],
      [3, 4],
      [2, 4],
    ],
    barres: [{ fromString: 5, toString: 1, fret: 2 }],
  },
  'F#': {
    fingers: [
      [5, 4],
      [4, 4],
      [3, 3],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 2 }],
  },
  Gb: {
    fingers: [
      [5, 4],
      [4, 4],
      [3, 3],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 2 }],
  },
  'C#': {
    fingers: [
      [4, 6],
      [3, 6],
      [2, 6],
    ],
    barres: [{ fromString: 5, toString: 1, fret: 4 }],
  },
  'G#': {
    fingers: [
      [5, 6],
      [4, 6],
      [3, 5],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 4 }],
  },
  'A#': {
    fingers: [
      [4, 3],
      [3, 3],
      [2, 3],
    ],
    barres: [{ fromString: 5, toString: 1, fret: 1 }],
  },
  'D#': {
    fingers: [
      [4, 8],
      [3, 8],
      [2, 8],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 6 }],
  },
  // Transponowane molle z katalogu pieśni (issue #573): h +2, e +2, a −2, d −2.
  'C#m': {
    fingers: [
      [4, 6],
      [3, 6],
      [2, 5],
    ],
    barres: [{ fromString: 5, toString: 1, fret: 4 }],
  },
  'F#m': {
    fingers: [
      [5, 4],
      [4, 4],
      [3, 2],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 2 }],
  },
  Gm: {
    fingers: [
      [5, 5],
      [4, 5],
      [3, 5],
    ],
    barres: [{ fromString: 6, toString: 1, fret: 3 }],
  },
  Cm: {
    fingers: [
      [4, 5],
      [3, 5],
      [2, 4],
    ],
    barres: [{ fromString: 5, toString: 1, fret: 3 }],
  },
}

import { describe, expect, it } from 'vitest'
import { describeChord, normalizePolishChord, transposeChord, ukuleleShape } from './chords.js'

describe('normalizePolishChord', () => {
  it('zamienia polskie molowe oznaczenia na symbole chord-symbol', () => {
    expect(normalizePolishChord('e')).toBe('Em')
    expect(normalizePolishChord('a')).toBe('Am')
    expect(normalizePolishChord('cis')).toBe('C#m')
    expect(normalizePolishChord('fis7')).toBe('F#m7')
  })

  it('obsługuje niemieckie H/B i durowe akordy', () => {
    expect(normalizePolishChord('H7')).toBe('B7')
    expect(normalizePolishChord('h')).toBe('Bm')
    expect(normalizePolishChord('B')).toBe('B')
    expect(normalizePolishChord('Bb')).toBe('Bb')
    expect(normalizePolishChord('C')).toBe('C')
    expect(normalizePolishChord('Gis')).toBe('G#')
  })

  it('odrzuca oznaczenia, które nie są akordami', () => {
    expect(normalizePolishChord('/2x')).toBeNull()
    expect(normalizePolishChord('')).toBeNull()
  })
})

describe('describeChord', () => {
  it('zwraca nazwę i nuty akordu', () => {
    const chord = describeChord('H7')
    expect(chord?.name).toBe('B7')
    expect(chord?.notes).toEqual(['B', 'D#', 'F#', 'A'])
  })

  it('traktuje wielkie B jako B-dur, nie B-bemol', () => {
    expect(describeChord('B')?.name).toBe('B')
    expect(describeChord('B')?.notes).toEqual(['B', 'D#', 'F#'])
  })

  it('zwraca nuty dla polskiego e-moll', () => {
    const chord = describeChord('e')
    expect(chord?.name).toBe('Em')
    expect(chord?.notes).toEqual(['E', 'G', 'B'])
  })

  it('zwraca null dla nieparsowalnego symbolu', () => {
    expect(describeChord('G4-3')).toBeNull()
  })
})

describe('transposeChord', () => {
  it('transponuje akord o podaną liczbę półtonów', () => {
    expect(transposeChord('D', 2)).toBe('E')
    expect(transposeChord('h', 2)).toBe('C#m')
  })

  it('zwraca null dla nieparsowalnego symbolu', () => {
    expect(transposeChord('G4-3', 2)).toBeNull()
  })
})

describe('ukuleleShape', () => {
  it('zwraca chwyty dla akordów ze słownika', () => {
    expect(ukuleleShape('C')).not.toBeNull()
    expect(ukuleleShape('h')).not.toBeNull()
    expect(ukuleleShape('B')).not.toBeNull()
  })

  it('używa wyłącznie strun 1-4 dla każdego akordu ze słownika', () => {
    const chords = ['D', 'G', 'A', 'C', 'e', 'E', 'a', 'd', 'h', 'F', 'B', 'F#', 'Gb', 'C#', 'G#', 'A#', 'D#']

    for (const chord of chords) {
      const shape = ukuleleShape(chord)
      expect(shape, chord).not.toBeNull()
      for (const [string] of shape?.fingers ?? []) {
        expect(string).toBeGreaterThanOrEqual(1)
        expect(string).toBeLessThanOrEqual(4)
      }
    }
  })
})

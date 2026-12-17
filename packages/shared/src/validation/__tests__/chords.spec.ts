/**
 * Testy walidacji akordów pieśni (E3-08) - TDD dla `validateSongChords`.
 */
import { describe, expect, it } from 'vitest'
import { CHORD_DICTIONARY } from '../../chords.js'
import { validateSongChords } from '../chords.js'

describe('validateSongChords', () => {
  it('nie zgłasza błędów dla akordów D G A ze słownika', () => {
    const issues = validateSongChords({ lines: [{ text: 'Refren', chords: 'D G A' }] }, CHORD_DICTIONARY)
    expect(issues).toEqual([])
  })

  it('nieznany symbol Hm7 wskazuje numer wiersza 1', () => {
    const issues = validateSongChords({ lines: [{ text: 'Zwrotka', chords: 'Hm7' }] }, CHORD_DICTIONARY)
    expect(issues).toHaveLength(1)
    expect(issues[0]?.line).toBe(1)
    expect(issues[0]?.messageKey).toBe('validation.chord.unknown')
  })

  it('puste pole akordów jest poprawne (część recytowana)', () => {
    const issues = validateSongChords({ lines: [{ text: 'Recytacja', chords: '' }] }, CHORD_DICTIONARY)
    expect(issues).toEqual([])
  })

  it('dwa błędne symbole dają dwa issues', () => {
    const issues = validateSongChords({ lines: [{ text: 'Refren', chords: 'Hm7 Fis7' }] }, CHORD_DICTIONARY)
    expect(issues).toHaveLength(2)
  })

  it('aliasy Fis i H są jawnie odrzucane - wymagany zapis kanoniczny (issue #573)', () => {
    const issues = validateSongChords({ lines: [{ text: 'Refren', chords: 'Fis H' }] }, CHORD_DICTIONARY)

    expect(issues).toHaveLength(2)
    expect(issues.map((issue) => issue.messageKey)).toEqual([
      'validation.chord.unknown',
      'validation.chord.unknown',
    ])
    // Kanoniczny zapis tych akordów przechodzi.
    expect(validateSongChords({ lines: [{ text: 'Refren', chords: 'F#m B' }] }, CHORD_DICTIONARY)).toEqual([])
  })
})

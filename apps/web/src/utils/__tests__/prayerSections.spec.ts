import { describe, expect, it } from 'vitest'
import { splitPrayerSections } from '../prayerSections'

describe('splitPrayerSections', () => {
  it('dzieli sześć zdań na dwie sekcje po trzy', () => {
    const body =
      'Pierwsze zdanie. Drugie zdanie. Trzecie zdanie. Czwarte zdanie. Piąte zdanie. Szóste zdanie.'

    expect(splitPrayerSections(body)).toEqual([
      'Pierwsze zdanie. Drugie zdanie. Trzecie zdanie.',
      'Czwarte zdanie. Piąte zdanie. Szóste zdanie.',
    ])
  })

  it('zwraca jedną sekcję dla dwóch zdań', () => {
    expect(splitPrayerSections('Boże, bądź miłościw. Amen.')).toEqual(['Boże, bądź miłościw. Amen.'])
  })

  it('zwraca pustą tablicę dla pustego tekstu', () => {
    expect(splitPrayerSections('')).toEqual([])
    expect(splitPrayerSections('   \n\t  ')).toEqual([])
  })

  it('zachowuje polskie znaki diakrytyczne i pełny tekst', () => {
    const body = 'Zażółć gęślą jaźń. Łódź jest piękna. Źródło bije mocno.'

    const sections = splitPrayerSections(body, 1)

    expect(sections).toEqual(['Zażółć gęślą jaźń.', 'Łódź jest piękna.', 'Źródło bije mocno.'])
    expect(sections.join(' ')).toBe(body)
  })

  it('normalizuje białe znaki i respektuje własny rozmiar sekcji', () => {
    const body = 'Raz.   Dwa.\nTrzy. Cztery.'

    expect(splitPrayerSections(body, 2)).toEqual(['Raz. Dwa.', 'Trzy. Cztery.'])
  })

  it('dzieli przed zdaniem zaczynającym się od cudzysłowu', () => {
    expect(splitPrayerSections('Bądź pozdrowiona. „Zdrowaś Maryjo”.', 1)).toEqual([
      'Bądź pozdrowiona.',
      '„Zdrowaś Maryjo”.',
    ])
  })

  it('nie dzieli po kropce, po której następuje mała litera', () => {
    expect(splitPrayerSections('Święty Michale, np. módl się. Amen.', 1)).toEqual([
      'Święty Michale, np. módl się.',
      'Amen.',
    ])
  })
})

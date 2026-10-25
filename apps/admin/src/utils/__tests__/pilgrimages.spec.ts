/** Testy logiki formularza pielgrzymki (E3-06): slug, zakres dat, ostrzeżenie RODO. */
import { describe, expect, it } from 'vitest'
import { dataPolicyChangeNeedsWarning, dateRangeError, uniqueSlug } from '../pilgrimages'

describe('uniqueSlug', () => {
  it('slug z nazwy gdy wolny', () => {
    expect(uniqueSlug('Pielgrzymka Warszawska', [])).toBe('pielgrzymka-warszawska')
  })

  it('dokleja -2 przy kolizji', () => {
    expect(uniqueSlug('Piesza', ['piesza'])).toBe('piesza-2')
  })

  it('inkrementuje sufiks przy wielu kolizjach', () => {
    expect(uniqueSlug('Piesza', ['piesza', 'piesza-2', 'piesza-3'])).toBe('piesza-4')
  })

  it('pusta nazwa daje domyslny slug', () => {
    expect(uniqueSlug('', [])).toBe('pielgrzymka')
    expect(uniqueSlug('!!!', [])).toBe('pielgrzymka')
  })
})

describe('dateRangeError', () => {
  it('null dla poprawnego zakresu', () => {
    expect(dateRangeError('2026-08-01', '2026-08-10')).toBeNull()
  })

  it('ten sam dzien to poprawny zakres', () => {
    expect(dateRangeError('2026-08-01', '2026-08-01')).toBeNull()
  })

  it('klucz bledu gdy koniec przed poczatkiem', () => {
    expect(dateRangeError('2026-08-10', '2026-08-01')).toBe('validation.dateRange')
  })

  it('klucz startDate gdy brak poczatku', () => {
    expect(dateRangeError('', '2026-08-01')).toBe('validation.startDate')
  })

  it('klucz endDate gdy brak konca', () => {
    expect(dateRangeError('2026-08-01', '')).toBe('validation.endDate')
  })
})

describe('dataPolicyChangeNeedsWarning', () => {
  it('true gdy zmiana collectPesel przy istniejacych uczestnikach', () => {
    expect(dataPolicyChangeNeedsWarning({ collectPesel: true }, { collectPesel: false }, 5)).toBe(true)
  })

  it('false gdy brak uczestnikow (negatywny: pusta pielgrzymka)', () => {
    expect(dataPolicyChangeNeedsWarning({ collectPesel: true }, { collectPesel: false }, 0)).toBe(false)
  })

  it('false gdy flaga bez zmian (negatywny: ten sam stan)', () => {
    expect(dataPolicyChangeNeedsWarning({ collectPesel: true }, { collectPesel: true }, 5)).toBe(false)
  })
})

/**
 * Narzędzia czasu i współrzędnych planu (E3-09/E3-10):
 * składanie ISO z daty i godziny, zakresy, walidacja lat/lng.
 */
import { describe, expect, it } from 'vitest'
import { combineDateAndTime, coordinatesError, localTimeFromIso, timeRangeError } from '@/utils/plan'

describe('combineDateAndTime', () => {
  it('składa datę i godzinę w poprawne ISO', () => {
    const iso = combineDateAndTime('2026-08-01', '07:30')
    expect(new Date(iso).getTime()).not.toBeNaN()
    expect(iso.endsWith('Z')).toBe(true)
  })

  it('pusta data albo godzina daje pusty wynik', () => {
    expect(combineDateAndTime('', '07:30')).toBe('')
    expect(combineDateAndTime('2026-08-01', '')).toBe('')
  })

  it('niepoprawna godzina daje pusty wynik', () => {
    expect(combineDateAndTime('2026-08-01', 'xx:yy')).toBe('')
    expect(combineDateAndTime('nie-data', '07:30')).toBe('')
  })

  it('godzina 00:00 jest poprawna (północ, nie brak)', () => {
    expect(combineDateAndTime('2026-08-01', '00:00')).not.toBe('')
  })
})

describe('localTimeFromIso', () => {
  it('wyciąga godzinę HH:MM z ISO', () => {
    const iso = combineDateAndTime('2026-08-01', '18:05')
    expect(localTimeFromIso(iso)).toBe('18:05')
  })

  it('puste i błędne wejście daje pusty wynik', () => {
    expect(localTimeFromIso(undefined)).toBe('')
    expect(localTimeFromIso('')).toBe('')
    expect(localTimeFromIso('nie-iso')).toBe('')
  })
})

describe('coordinatesError', () => {
  it('poprawne współrzędne przechodzą', () => {
    expect(coordinatesError(52.23, 21.01)).toBeNull()
    expect(coordinatesError(-90, -180)).toBeNull()
    expect(coordinatesError(90, 180)).toBeNull()
  })

  it('null i NaN są odrzucane', () => {
    expect(coordinatesError(null, 21.01)).toBe('validation.lat')
    expect(coordinatesError(52.23, null)).toBe('validation.lng')
    expect(coordinatesError(Number.NaN, 21.01)).toBe('validation.lat')
  })

  it('zakres poza granicami jest odrzucany', () => {
    expect(coordinatesError(91, 0)).toBe('validation.lat')
    expect(coordinatesError(-91, 0)).toBe('validation.lat')
    expect(coordinatesError(0, 181)).toBe('validation.lng')
    expect(coordinatesError(0, -181)).toBe('validation.lng')
  })
})

describe('timeRangeError', () => {
  it('brak końca jest dozwolony', () => {
    expect(timeRangeError('2026-08-01T07:00:00.000Z', undefined)).toBeNull()
  })

  it('koniec po początku przechodzi', () => {
    expect(timeRangeError('2026-08-01T07:00:00.000Z', '2026-08-01T08:00:00.000Z')).toBeNull()
  })

  it('koniec przed początkiem i równy początkowi są odrzucane', () => {
    expect(timeRangeError('2026-08-01T08:00:00.000Z', '2026-08-01T07:00:00.000Z')).toBe('validation.endAt')
    expect(timeRangeError('2026-08-01T07:00:00.000Z', '2026-08-01T07:00:00.000Z')).toBe('validation.endAt')
  })

  it('brak początku przy podanym końcu jest odrzucany', () => {
    expect(timeRangeError('', '2026-08-01T08:00:00.000Z')).toBe('validation.startAt')
  })
})

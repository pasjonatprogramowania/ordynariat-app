/**
 * Ujednolicenie formatu dat (decyzja: DD.MM.YYYY + Intl 'pl-PL'):
 * daty dzienne czytelne dla 30-70 lat, format techniczny YYYY-MM-DD
 * znika z UI (zostaje tylko w formatIsoDate, poza widokami).
 */
import { describe, expect, it } from 'vitest'
import { formatDateTime, formatDayMonthYear, formatIsoDate } from '../dates.js'

describe('formatDayMonthYear', () => {
  it('formatuje datę dzienną DD.MM.YYYY bez przesunięcia strefy', () => {
    expect(formatDayMonthYear('2026-05-01')).toBe('01.05.2026')
  })

  it('zwraca myślnik przy braku lub nieparsowalnej dacie', () => {
    expect(formatDayMonthYear()).toBe('—')
    expect(formatDayMonthYear(null)).toBe('—')
    expect(formatDayMonthYear('nie-data')).toBe('—')
  })

  it('nigdy nie zwraca formatu technicznego YYYY-MM-DD', () => {
    expect(formatDayMonthYear('2026-05-01T14:30:00')).not.toMatch(/^\d{4}-\d{2}-\d{2}/)
    expect(formatDayMonthYear('2026-05-01T14:30:00')).toMatch(/^\d{2}\.\d{2}\.\d{4}$/)
  })

  it('przyjmuje format PocketBase z czasem (spacja zamiast T)', () => {
    expect(formatDayMonthYear('2026-06-01 10:00:00.000Z')).toBe('01.06.2026')
  })
})

describe('formatDateTime', () => {
  it('formatuje datę z czasem przez Intl pl-PL', () => {
    const text = formatDateTime('2026-05-01T14:30:00')
    expect(text).toContain('2026')
    expect(text).toContain(':')
  })

  it('nie pokazuje formatu technicznego YYYY-MM-DD na początku', () => {
    expect(formatDateTime('2026-05-01T14:30:00')).not.toMatch(/^\d{4}-\d{2}-\d{2}/)
  })

  it('zwraca myślnik przy braku, nullu lub nieparsowalnej dacie', () => {
    expect(formatDateTime()).toBe('—')
    expect(formatDateTime(null)).toBe('—')
    expect(formatDateTime('nie-data')).toBe('—')
  })
})

describe('formatIsoDate', () => {
  it('przepuszcza datę dzienną bez konwersji strefy', () => {
    expect(formatIsoDate('2026-05-01')).toBe('2026-05-01')
  })

  it('zwraca myślnik przy braku danych', () => {
    expect(formatIsoDate()).toBe('—')
    expect(formatIsoDate(null)).toBe('—')
  })
})

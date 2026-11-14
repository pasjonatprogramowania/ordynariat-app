import { describe, expect, it } from 'vitest'
import { formatPhonePl, normalizeTimestamp, parseTimestamp } from './utils.js'

describe('formatPhonePl (ADR-0044)', () => {
  it('formatuje 9 cyfr do +48 XXX XXX XXX', () => {
    expect(formatPhonePl('600100200')).toBe('+48 600 100 200')
    expect(formatPhonePl('+48600100200')).toBe('+48 600 100 200')
    expect(formatPhonePl('+48 600-100-200')).toBe('+48 600 100 200')
    expect(formatPhonePl('0048600100200')).toBe('+48 600 100 200')
    expect(formatPhonePl('0600100200')).toBe('+48 600 100 200')
  })

  it('zostawia już poprawny format', () => {
    expect(formatPhonePl('+48 000 000 000')).toBe('+48 000 000 000')
  })

  it('nie zgaduje przy niepoprawnej długości', () => {
    expect(formatPhonePl('65425522')).toBe('65425522')
    expect(formatPhonePl('123')).toBe('123')
  })

  it('pusty i null dają pusty tekst', () => {
    expect(formatPhonePl('')).toBe('')
    expect(formatPhonePl(null)).toBe('')
    expect(formatPhonePl(undefined)).toBe('')
  })
})

describe('normalizeTimestamp & parseTimestamp (Safari/WebKit)', () => {
  it('zamienia spację po dacie PocketBase na T zachowując ISO', () => {
    expect(normalizeTimestamp('2026-08-12 08:00:00.000Z')).toBe('2026-08-12T08:00:00.000Z')
    expect(normalizeTimestamp('2026-08-12 08:00:00')).toBe('2026-08-12T08:00:00')
    expect(normalizeTimestamp('2026-08-12T08:00:00.000Z')).toBe('2026-08-12T08:00:00.000Z')
    expect(normalizeTimestamp('   ')).toBe('')
    expect(normalizeTimestamp(null)).toBe('')
  })

  it('parsuje poprawne daty i zwraca null dla nieprawidłowych', () => {
    const parsed = parseTimestamp('2026-08-12 08:00:00.000Z')
    expect(parsed?.getTime()).toBe(Date.UTC(2026, 7, 12, 8, 0, 0))
    expect(parseTimestamp('not-a-date')).toBeNull()
    expect(parseTimestamp('')).toBeNull()
    expect(parseTimestamp(undefined)).toBeNull()
  })
})

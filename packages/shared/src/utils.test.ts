import { describe, expect, it } from 'vitest'
import { apiBaseForPage, formatPhonePl, normalizeTimestamp, parseTimestamp } from './utils.js'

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

describe('apiBaseForPage (dostęp z sieci lokalnej)', () => {
  it('zostawia publiczny adres API bez zmian', () => {
    expect(apiBaseForPage('https://api.example.org', 'http://192.168.1.50:8080')).toBe(
      'https://api.example.org',
    )
  })

  it('zamienia loopback na origin strony, gdy strona działa z innego hosta', () => {
    expect(apiBaseForPage('http://localhost:8080', 'http://192.168.1.50:8080')).toBe(
      'http://192.168.1.50:8080',
    )
    expect(apiBaseForPage('http://127.0.0.1:8090', 'http://10.0.2.2:8080')).toBe('http://10.0.2.2:8080')
  })

  it('zostawia loopback, gdy strona też działa na loopbacku', () => {
    expect(apiBaseForPage('http://localhost:8090', 'http://localhost:5173')).toBe('http://localhost:8090')
  })

  it('nie wywraca się na niepoprawnym adresie', () => {
    expect(apiBaseForPage('nie-url', 'http://192.168.1.50:8080')).toBe('nie-url')
  })

  it('zostawia pusty string i obsługuje IPv6 loopback', () => {
    expect(apiBaseForPage('', 'http://192.168.1.50:8080')).toBe('')
    expect(apiBaseForPage('http://[::1]:8080', 'http://192.168.1.50:8080')).toBe('http://192.168.1.50:8080')
  })

  it('nie przepisuje na origin nie-HTTP', () => {
    expect(apiBaseForPage('http://localhost:8080', 'chrome-extension://abcdef')).toBe('http://localhost:8080')
  })
})

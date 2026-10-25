import { describe, expect, it } from 'vitest'
import { formatStaleness } from '../staleness'

const now = new Date('2026-10-25T12:00:00.000Z')

describe('formatStaleness', () => {
  it('zwraca pusty string, gdy nie ma znacznika czasu', () => {
    expect(formatStaleness(null, now, 'pl')).toBe('')
  })

  it('dla danych sprzed 30 s mówi "przed chwilą"', () => {
    expect(formatStaleness(new Date(now.getTime() - 30_000).toISOString(), now, 'pl')).toBe('przed chwilą')
  })

  it('dla danych sprzed 10 min podaje minuty', () => {
    expect(formatStaleness(new Date(now.getTime() - 10 * 60_000).toISOString(), now, 'pl')).toBe(
      '10 min temu',
    )
  })

  it('dla danych z tego samego dnia podaje godzinę', () => {
    const saved = new Date(now.getTime() - 5 * 60 * 60_000)
    expect(formatStaleness(saved.toISOString(), now, 'pl')).toMatch(/^dane z \d{2}:\d{2}$/)
  })

  it('dla danych z innego dnia podaje datę i godzinę', () => {
    const saved = new Date(now.getTime() - 48 * 60 * 60_000)
    expect(formatStaleness(saved.toISOString(), now, 'pl')).toMatch(/^dane z \d{2}\.\d{2}, \d{2}:\d{2}$/)
  })

  it('nie rzuca dla uszkodzonego znacznika', () => {
    expect(formatStaleness('nie-data', now, 'pl')).toBe('')
  })
})

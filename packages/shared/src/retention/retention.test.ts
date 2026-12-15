/**
 * Testy czystej logiki retencji (ADR-0085, rodo.md § 3) - przypadki brzegowe.
 * Czystka: `end_date + 14 dni` (+ opcjonalne przesunięcie w miesiącach).
 */
import { describe, expect, it } from 'vitest'
import { addMonthsUtc, computeDueRecords, type RetentionSource } from './retention.js'

const now = new Date('2026-10-25T03:00:00.000Z')
const daysAgo = (days: number): string => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()

const source = (overrides: Partial<RetentionSource> = {}): RetentionSource => ({
  pilgrimages: [],
  participants: [],
  accessLogs: [],
  emailMessages: [],
  ...overrides,
})

describe('computeDueRecords', () => {
  it('czyści uczestników pielgrzymki zakończonej 15 dni temu', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: daysAgo(15), retentionMonths: 0 }],
        participants: [
          { id: 'u1', pilgrimage: 'p1', createdAt: '2026-08-01T10:00:00.000Z' },
          { id: 'u2', pilgrimage: 'p2', createdAt: '2026-08-01T10:00:00.000Z' },
        ],
      }),
      now,
    )
    expect(scope.pilgrimageIds).toEqual(['p1'])
    expect(scope.participantIds).toEqual(['u1'])
    expect(scope.participantCount).toBe(1)
  })

  it('NEGATYWNY: nie czyści pielgrzymki zakończonej 13 dni temu', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: daysAgo(13), retentionMonths: 0 }],
        participants: [{ id: 'u1', pilgrimage: 'p1', createdAt: '2026-08-01T10:00:00.000Z' }],
      }),
      now,
    )
    expect(scope.pilgrimageIds).toEqual([])
    expect(scope.participantIds).toEqual([])
  })

  it('NEGATYWNY: przesunięcie czystki o 1 miesiąc chroni pielgrzymkę sprzed 15 dni', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: daysAgo(15), retentionMonths: 1 }],
        participants: [{ id: 'u1', pilgrimage: 'p1', createdAt: '2026-08-01T10:00:00.000Z' }],
      }),
      now,
    )
    expect(scope.participantIds).toEqual([])
  })

  it('przycina przesunięcie > 12 miesięcy i raportuje ostrzeżenie', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: '2024-01-01T00:00:00.000Z', retentionMonths: 24 }],
      }),
      now,
    )
    expect(scope.warnings.join(' ')).toContain('24')
    expect(scope.pilgrimageIds).toEqual(['p1'])
  })

  it('obsługuje 29 lutego bez przesunięcia strefy', () => {
    const result = addMonthsUtc(new Date('2024-02-29T12:00:00.000Z'), 12)
    expect(result.toISOString()).toBe('2025-02-28T12:00:00.000Z')
  })

  it('rotuje logi dostępu i kolejkę e-maili starsze niż 14 dni', () => {
    const scope = computeDueRecords(
      source({
        accessLogs: [
          { id: 'a-old', createdAt: daysAgo(15) },
          { id: 'a-new', createdAt: daysAgo(13) },
        ],
        emailMessages: [
          { id: 'e-old', createdAt: daysAgo(15) },
          { id: 'e-new', createdAt: daysAgo(13) },
        ],
      }),
      now,
    )
    expect(scope.accessLogIds).toEqual(['a-old'])
    expect(scope.emailMessageIds).toEqual(['e-old'])
  })
})

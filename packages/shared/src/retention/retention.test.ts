/**
 * Testy czystej logiki retencji (R-03) - przypadki brzegowe.
 */
import { describe, expect, it } from 'vitest'
import { addMonthsUtc, computeDueRecords, type RetentionSource } from './retention.js'

const now = new Date('2026-10-25T03:00:00.000Z')

const source = (overrides: Partial<RetentionSource> = {}): RetentionSource => ({
  pilgrimages: [],
  participants: [],
  accessLogs: [],
  emailMessages: [],
  ...overrides,
})

describe('computeDueRecords', () => {
  it('zwraca uczestników pielgrzymki zakończonej 13 miesięcy temu', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: '2025-09-20T18:00:00.000Z', retentionMonths: 12 }],
        participants: [
          { id: 'u1', pilgrimage: 'p1', createdAt: '2025-08-01T10:00:00.000Z' },
          { id: 'u2', pilgrimage: 'p2', createdAt: '2025-08-01T10:00:00.000Z' },
        ],
      }),
      now,
    )
    expect(scope.participantIds).toEqual(['u1'])
    expect(scope.participantCount).toBe(1)
  })

  it('nie obejmuje pielgrzymki kończącej się dziś', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: '2026-10-25T03:00:00.000Z', retentionMonths: 12 }],
        participants: [{ id: 'u1', pilgrimage: 'p1', createdAt: '2025-08-01T10:00:00.000Z' }],
      }),
      now,
    )
    expect(scope.participantIds).toEqual([])
  })

  it('odrzuca retention_months > 12 i raportuje ostrzeżenie', () => {
    const scope = computeDueRecords(
      source({
        pilgrimages: [{ id: 'p1', endDate: '2024-01-01T00:00:00.000Z', retentionMonths: 24 }],
      }),
      now,
    )
    expect(scope.warnings.join(' ')).toContain('24')
  })

  it('obsługuje 29 lutego bez przesunięcia strefy', () => {
    const result = addMonthsUtc(new Date('2024-02-29T12:00:00.000Z'), 12)
    expect(result.toISOString()).toBe('2025-02-28T12:00:00.000Z')
  })

  it('liczy logi dostępu starsze niż 12 miesięcy i e-maile starsze niż 90 dni', () => {
    const scope = computeDueRecords(
      source({
        accessLogs: [
          { id: 'a-old', createdAt: '2025-01-01T00:00:00.000Z' },
          { id: 'a-new', createdAt: '2026-10-01T00:00:00.000Z' },
        ],
        emailMessages: [
          { id: 'e-old', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: 'e-new', createdAt: '2026-10-01T00:00:00.000Z' },
        ],
      }),
      now,
    )
    expect(scope.accessLogIds).toEqual(['a-old'])
    expect(scope.emailMessageIds).toEqual(['e-old'])
  })
})

import { describe, expect, it } from 'vitest'
import { formatPlanDayDate } from '../dates'

describe('formatPlanDayDate', () => {
  it('formatuje datę ISO z godziną po polsku', () => {
    expect(formatPlanDayDate('2026-08-15 00:00:00.000Z')).toBe('15 sierpnia 2026, sobota')
  })

  it('nie przesuwa dnia dla daty bez godziny', () => {
    expect(formatPlanDayDate('2026-08-16')).toBe('16 sierpnia 2026, niedziela')
  })

  it('zwraca pusty tekst dla braku lub nieprawidłowej daty', () => {
    expect(formatPlanDayDate()).toBe('')
    expect(formatPlanDayDate('nie-data')).toBe('')
  })
})

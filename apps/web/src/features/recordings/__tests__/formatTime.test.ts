// Czas odtwarzania w widoku nagrań: m:ss, a od godziny h:mm:ss.
import { describe, expect, it } from 'vitest'
import { formatTime } from '../formatTime'

describe('formatTime', () => {
  it('formatuje minuty i sekundy z dopełnieniem zerem', () => {
    expect(formatTime(0)).toBe('0:00')
    expect(formatTime(5)).toBe('0:05')
    expect(formatTime(312.6)).toBe('5:12')
  })

  it('od godziny pokazuje godziny', () => {
    expect(formatTime(3600)).toBe('1:00:00')
    expect(formatTime(3725)).toBe('1:02:05')
  })

  it('wartości niepoprawne traktuje jak zero', () => {
    expect(formatTime(Number.NaN)).toBe('0:00')
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00')
    expect(formatTime(-4)).toBe('0:00')
  })
})

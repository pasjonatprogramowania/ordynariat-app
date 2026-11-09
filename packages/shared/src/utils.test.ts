import { describe, expect, it } from 'vitest'
import { formatPhonePl } from './utils.js'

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

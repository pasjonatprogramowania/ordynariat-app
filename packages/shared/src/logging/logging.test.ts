import { describe, expect, it } from 'vitest'
import { maskEmail } from './maskEmail.js'
import { redact, REDACTED_KEYS, REDACTED_VALUE } from './redact.js'

describe('maskEmail', () => {
  it('maskuje nazwisko w adresie', () => {
    expect(maskEmail('jan@example.com')).toBe('j***@example.com')
    expect(maskEmail('jan.kowalski+tag@example.com')).toBe('j***@example.com')
  })

  it('dla adresu jednoliterowego pokazuje gwiazdkę', () => {
    expect(maskEmail('a@example.com')).toBe('*@example.com')
  })

  it('nie rzuca dla pustych wartości', () => {
    expect(maskEmail('')).toBe('***')
    expect(maskEmail(null)).toBe('***')
    expect(maskEmail(undefined)).toBe('***')
  })
})

describe('redact', () => {
  it('rozpoznaje e-mail po kropce w środku domeny i nie zwalnia na długim tekście', () => {
    expect(redact('jan@example.com')).not.toContain('jan@')
    for (const text of ['jan@example', 'jan@.pl', 'jan@example.', 'jan@a@b.pl', 'jan @example.com']) {
      expect(redact(text)).toBe(text)
    }
    const long = `a@${'.'.repeat(100_000)}@`
    const start = performance.now()
    expect(redact(long)).toBe(long)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('usuwa wrażliwe klucze i maskuje e-maile oraz kody', () => {
    const input = {
      password: 'tajne',
      token: 'abc',
      otpId: 'xyz',
      nested: { email: 'jan@example.com', code: '123456' },
      safe: 'ok',
    }
    const output = redact(input) as Record<string, unknown>
    expect(output.password).toBe(REDACTED_VALUE)
    expect(output.token).toBe(REDACTED_VALUE)
    expect(output.otpId).toBe(REDACTED_VALUE)
    expect(output.nested).toEqual({ email: 'j***@example.com', code: REDACTED_VALUE })
    expect(output.safe).toBe('ok')
  })

  it('nie modyfikuje wejścia', () => {
    const input = { password: 'tajne', nested: { email: 'jan@example.com' } }
    const copy = JSON.parse(JSON.stringify(input))
    redact(input)
    expect(input).toEqual(copy)
  })

  it('eksportuje listę kluczy', () => {
    expect(REDACTED_KEYS).toContain('authorization')
    expect(REDACTED_KEYS).toContain('cookie')
  })

  it('nie rzuca na cyklicznym obiekcie do głębokości 5', () => {
    const input: Record<string, unknown> = {}
    input.self = input
    expect(() => redact(input)).not.toThrow()
  })
})

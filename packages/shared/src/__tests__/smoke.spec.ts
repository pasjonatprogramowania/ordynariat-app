/**
 * Test dymny projektu shared (T-01): dowód, że czyste funkcje domenowe
 * działają pod runnerem (projekt `unit`/`shared`, środowisko node).
 */
import { describe, expect, it } from 'vitest'
import { maskEmail, slugify } from '../utils.js'

describe('shared smoke', () => {
  it('maskuje adres e-mail w logach (AGENTS.md § 5)', () => {
    expect(maskEmail('jan.przykladowy@example.com')).toBe('j***@example.com')
  })

  it('maskuje wartość bez znaku @', () => {
    expect(maskEmail('bez-malpki')).toBe('***')
  })

  it('sluguje polskie znaki i spacje', () => {
    expect(slugify('Pielgrzymka Testowa 2027')).toBe('pielgrzymka-testowa-2027')
  })
})

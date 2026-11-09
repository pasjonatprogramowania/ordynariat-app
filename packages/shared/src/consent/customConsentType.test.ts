import { describe, expect, it } from 'vitest'
import {
  CUSTOM_CONSENT_TYPE_MAX,
  customConsentTypeSchema,
  normalizeCustomConsentType,
} from './customConsentType.js'

describe('własny typ zgody (E3-14)', () => {
  it('przycina białe znaki z obu stron', () => {
    expect(normalizeCustomConsentType('  Zgoda na SMS  ')).toBe('Zgoda na SMS')
  })

  it('nie-tekst traktuje jak brak wartości', () => {
    expect(normalizeCustomConsentType(null)).toBe('')
    expect(normalizeCustomConsentType(undefined)).toBe('')
  })

  it('poprawna nazwa przechodzi walidację', () => {
    expect(customConsentTypeSchema.safeParse('Zgoda na SMS').success).toBe(true)
  })

  it('pusty tekst po przycięciu jest odrzucany', () => {
    expect(customConsentTypeSchema.safeParse('').success).toBe(false)
    expect(customConsentTypeSchema.safeParse('   ').success).toBe(false)
  })

  it('tekst dłuższy niż limit jest odrzucany', () => {
    expect(customConsentTypeSchema.safeParse('a'.repeat(CUSTOM_CONSENT_TYPE_MAX + 1)).success).toBe(false)
    expect(customConsentTypeSchema.safeParse('a'.repeat(CUSTOM_CONSENT_TYPE_MAX)).success).toBe(true)
  })
})

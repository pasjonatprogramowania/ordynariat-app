import { describe, expect, it } from 'vitest'
import { CONSENT_TEXTS, CONSENT_VERSION } from './consentTexts.js'
import { consentSchema, consentSchemaFor } from './consentSchema.js'

describe('zgody (R-02)', () => {
  it('wersja treści jest stałą', () => {
    expect(CONSENT_VERSION).toBe('2026-10-11-v1')
  })

  it('zgoda na przetwarzanie jest wymagana', () => {
    const result = consentSchema.safeParse({
      processing: false,
      health: false,
      image: false,
      version: CONSENT_VERSION,
    })
    expect(result.success).toBe(false)
  })

  it('dane o zdrowiu wymagają osobnej zgody, gdy pielgrzymka je zbiera', () => {
    const schema = consentSchemaFor({ collectsHealth: true })
    const result = schema.safeParse({
      processing: true,
      health: false,
      image: false,
      version: CONSENT_VERSION,
    })
    expect(result.success).toBe(false)
  })

  it('wizerunek jest niezależny od zdrowia', () => {
    const schema = consentSchemaFor({ collectsHealth: false })
    const result = schema.safeParse({
      processing: true,
      health: false,
      image: true,
      version: CONSENT_VERSION,
    })
    expect(result.success).toBe(true)
  })

  it('treści klauzul nie zawierają domyślnego true', () => {
    expect(CONSENT_TEXTS.processing.required).toBe(true)
    expect(CONSENT_TEXTS.health.required).toBe(false)
  })
})

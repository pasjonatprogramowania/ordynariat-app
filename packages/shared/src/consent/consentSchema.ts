/**
 * Schemat zgód (R-02) - walidacja po stronie klienta i kontrakt dla hooka.
 *
 * Zasada wiążąca: żadne pole zgody nie ma wartości domyślnej `true`.
 * `consentProcessing` musi być jawnie zaznaczone, a dane o zdrowiu wymagają
 * osobnej zgody (art. 9 RODO).
 */
import { z } from 'zod'
import { CONSENT_VERSION } from './consentTexts.js'

export const consentSchema = z
  .object({
    processing: z.literal(true, { error: 'validation.consentProcessing' }),
    health: z.boolean(),
    image: z.boolean(),
    version: z.literal(CONSENT_VERSION, { error: 'validation.consentVersion' }),
  })
  .refine((value) => value.processing, {
    message: 'validation.consentProcessing',
    path: ['processing'],
  })

export type Consents = z.infer<typeof consentSchema>

export interface ConsentConfig {
  /** Czy pielgrzymka zbiera dane o zdrowiu (flaga konfiguracyjna). */
  collectsHealth: boolean
  /** Czy w formularzu wypełniono pole zdrowia (wymusza zgodę). */
  hasHealthNotes?: boolean
}

/** Schemat zależny od konfiguracji pielgrzymki (superRefine). */
export const consentSchemaFor = (config: ConsentConfig) =>
  consentSchema.superRefine((value, ctx) => {
    const needsHealth = config.collectsHealth || config.hasHealthNotes === true
    if (needsHealth && !value.health) {
      ctx.addIssue({
        code: 'custom',
        message: 'validation.consentHealth',
        path: ['health'],
      })
    }
  })

export type ConsentInput = Consents

/**
 * Własny typ zgody (E3-14) - wolny tekst organizatora dla zgody `other`.
 *
 * Przechowywanie: `participants.consent_custom_type` (text, max 120).
 * Zgoda `other` istnieje, gdy pole jest niepuste. Bez nowej kolekcji (YAGNI).
 */
import { z } from 'zod'

/** Limit długości własnej nazwy typu zgody (jak `military_unit`). */
export const CUSTOM_CONSENT_TYPE_MAX = 120

/** Przycięcie nazwy; nie-tekst to brak wartości (nigdy wyjątek). */
export const normalizeCustomConsentType = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : ''

/**
 * Walidacja nazwy własnego typu: wymagana, po trim, max 120 znaków.
 *
 * Klucz docelowy `validation.customConsentType` NIE istnieje w locale
 * (zakaz edycji `locales/*.json`) — zgłoszony koordynatorowi do dodania
 * centralnie. Tymczasem istniejący `validation.required`; limit długości
 * i tak egzekwuje `maxlength` w dialogu i `max: 120` w kolekcji.
 */
export const customConsentTypeSchema = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, { message: 'validation.required' })
  .refine((value) => value.length <= CUSTOM_CONSENT_TYPE_MAX, {
    message: 'validation.required',
  })

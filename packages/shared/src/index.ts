/**
 * Publiczne API `packages/shared` - jedyne miejsce typów domenowych,
 * walidacji zod i mapowania rekordów PocketBase na model aplikacji (ADR-0014 § 1).
 *
 * Pakieta NIE zawiera Vue, Vuetify, Pinia ani logiki sieciowej.
 */
export * from './types.js'
export * from './provenance.js'
export * from './constants.js'
export * from './constants/maps.js'
export * from './i18n.js'
export * from './result.js'
export * from './utils.js'
export * from './search.js'
export * from './avatar.js'
export * from './chords.js'
export * from './validation.js'
export * from './validation/chords.js'
export * from './schemas/records.js'
export * from './mappers/index.js'
export * from './consent/consentTexts.js'
export * from './consent/consentSchema.js'
export * from './consent/customConsentType.js'
export * from './logging/redact.js'
export * from './logging/logger.js'
export * from './retention/retention.js'
export * from './otp/pendingOtp.js'
export * from './otp/staffLoginCode.js'
export * from './cloudflareAi.js'
export * from './features.js'
export * from './featureSchemas.js'
export { default as sharedPl } from './locales/pl.json'
export * from './crypto/chatCrypto.js'
export * from './crypto/fileCrypto.js'

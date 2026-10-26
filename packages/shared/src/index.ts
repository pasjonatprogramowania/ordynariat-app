/**
 * Publiczne API `packages/shared` - jedyne miejsce typów domenowych,
 * walidacji zod i mapowania rekordów PocketBase na model aplikacji (ADR-0014 § 1).
 *
 * Pakieta NIE zawiera Vue, Vuetify, Pinia ani logiki sieciowej.
 */
export * from './types.js'
export * from './constants.js'
export * from './i18n.js'
export * from './result.js'
export * from './utils.js'
export * from './chords.js'
export * from './validation.js'
export * from './validation/chords.js'
export * from './schemas/records.js'
export * from './mappers/index.js'
export { default as sharedPl } from './locales/pl.json'

/**
 * Publiczne API `packages/api-client` - jedyna warstwa dostępu do danych
 * dla aplikacji pielgrzyma i panelu organizatora (ADR-0014).
 *
 * Pakiet NIE zawiera Vue ani logiki UI. Typy domenowe żyją w `@ordynariat/shared`.
 */
export * from './http.js'
export * from './result.js'
export * from './cache.js'
export * from './storage.js'
export * from './client.js'
export * from './session.js'
export * from './repositories.js'
export * from './repositories/cloudflareAiRepo.js'
export * from './repositories/liveMassRepo.js'
export * from './repositories/chatRepo.js'
export * from './realtime/sse.js'
export * from './queue/types.js'
export * from './queue/writeQueue.js'
export * from './apiCaches.js'
export * from './e2ee/keyStore.js'
export * from './e2ee/chatE2ee.js'
export * from './e2ee/chatKeyTransport.js'
export * from './e2ee/messageCrypto.js'
export * from './e2ee/attachments.js'
export * from './e2ee/passkeyPrf.js'
export * from './e2ee/qrPairing.js'

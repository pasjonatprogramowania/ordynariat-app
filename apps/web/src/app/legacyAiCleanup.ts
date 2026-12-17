/**
 * Jednorazowe sprzątanie po funkcjach usuniętych w ADR-0103 (#583): tłumacz dokumentów,
 * asystent AI i modele mszy w przeglądarce. Bez tego urządzenie trzymałoby klucz
 * OpenRouter, historię rozmów i setki MB modeli, których nic już nie używa.
 * Nazwy pochodzą z usuniętego kodu (ADR-0059, ADR-0064, ADR-0070, ADR-0080).
 */
export const LEGACY_AI_STORAGE_KEYS = [
  'ordynariat:assistant:settings-v1',
  'ordynariat:cloudflare:transcription-consent-v1',
  'ordynariat:live-stt-size-v1',
  'ordynariat:live-provider-v1',
  'ordynariat:translator-provider-v1',
  'ordynariat:local-translator:models-v1',
  'ordynariat:local-translator:verify-v1',
] as const

export const LEGACY_AI_DATABASES = ['ordynariat-assistant'] as const

export const LEGACY_AI_CACHES = [
  'transformers-cache',
  'ordynariat-onnx-ocr-v1',
  'model-partials-v1',
  'ordynariat-onnx-runtime-v1',
] as const

interface LegacyAiEnv {
  storage: Pick<Storage, 'removeItem'>
  indexedDB?: Pick<IDBFactory, 'deleteDatabase'>
  caches?: Pick<CacheStorage, 'delete'>
}

const browserEnv = (): LegacyAiEnv => ({
  storage: localStorage,
  indexedDB: typeof indexedDB === 'undefined' ? undefined : indexedDB,
  caches: typeof caches === 'undefined' ? undefined : caches,
})

/** Usuwa dane usuniętych funkcji AI; każdy błąd jest ignorowany (to tylko sprzątanie). */
export async function clearLegacyAiData(env: LegacyAiEnv = browserEnv()): Promise<void> {
  for (const key of LEGACY_AI_STORAGE_KEYS) {
    try {
      env.storage.removeItem(key)
    } catch {
      /* tryb prywatny / zablokowany storage */
    }
  }
  for (const name of LEGACY_AI_DATABASES) {
    try {
      env.indexedDB?.deleteDatabase(name)
    } catch {
      /* brak IndexedDB */
    }
  }
  await Promise.all(LEGACY_AI_CACHES.map((name) => env.caches?.delete(name).catch(() => false)))
}

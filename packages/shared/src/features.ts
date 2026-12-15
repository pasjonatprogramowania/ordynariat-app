/**
 * Rejestr funkcji aplikacji pielgrzyma, które admin może wyłączyć dla grupy (ADR-0093, #470).
 *
 * Identyfikatory są równe `id` zakładek z `apps/web/src/app/navTabs.ts` (nazwom tras)
 * i wartościom pola `groups.disabled_features` w migracji `1751010000_group_disabled_features.js`.
 * Zakładek rdzeniowych (plan, modlitwy, śpiewnik, mapa…) celowo tu nie ma — nie da się ich wyłączyć.
 * Nowa funkcja = wpis tutaj + migracja z nową wartością pola.
 */
export const APP_FEATURE_IDS = [
  'asystent',
  'msza',
  'tlumacz',
  'chat',
  'nagrania',
  'dysk',
  'dokumenty',
] as const

export type AppFeatureId = (typeof APP_FEATURE_IDS)[number]

export const isAppFeatureId = (value: string): value is AppFeatureId =>
  (APP_FEATURE_IDS as readonly string[]).includes(value)

/** Brak danych = funkcja włączona; zakładka spoza rejestru nigdy nie jest wyłączona. */
export const isFeatureDisabled = (disabled: readonly string[] | undefined, tabId: string): boolean =>
  isAppFeatureId(tabId) && (disabled ?? []).includes(tabId)

/**
 * Walidacja listy wyłączonych funkcji bez `zod` (budżet initial JS, AGENTS.md § 8.4).
 * Zwraca listę albo `null`, gdy wartość nie jest tablicą znanych identyfikatorów.
 */
const isAppFeatureList = (value: unknown): value is AppFeatureId[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string' && isAppFeatureId(v))

export const parseDisabledFeatures = (value: unknown): AppFeatureId[] | null =>
  isAppFeatureList(value) ? value : null

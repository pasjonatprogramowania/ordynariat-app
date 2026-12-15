/**
 * Rejestr funkcji aplikacji pielgrzyma, które admin może wyłączyć dla grupy (ADR-0093, #470).
 *
 * Identyfikatory są równe `id` zakładek z `apps/web/src/app/navTabs.ts` (nazwom tras)
 * i wartościom pola `groups.disabled_features` w migracji `1751010000_group_disabled_features.js`.
 * Zakładek rdzeniowych (plan, modlitwy, śpiewnik, mapa…) celowo tu nie ma — nie da się ich wyłączyć.
 * Nowa funkcja = wpis tutaj + migracja z nową wartością pola.
 */
import { z } from 'zod'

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

export const appFeatureIdSchema = z.enum(APP_FEATURE_IDS)

/** Lista wyłączonych funkcji grupy; pusta = wszystko włączone. */
export const disabledFeaturesSchema = z.array(appFeatureIdSchema)

export const isAppFeatureId = (value: string): value is AppFeatureId =>
  (APP_FEATURE_IDS as readonly string[]).includes(value)

/** Brak danych = funkcja włączona; zakładka spoza rejestru nigdy nie jest wyłączona. */
export const isFeatureDisabled = (disabled: readonly string[] | undefined, tabId: string): boolean =>
  isAppFeatureId(tabId) && (disabled ?? []).includes(tabId)

/**
 * Schematy zod dla flag funkcji grupy (ADR-0093). Osobny moduł, żeby `features.ts`
 * (używany w ścieżce startowej aplikacji pielgrzyma) nie dociągał `zod` do initial JS.
 */
import { z } from 'zod'
import { APP_FEATURE_IDS } from './features.js'

export const appFeatureIdSchema = z.enum(APP_FEATURE_IDS)

/** Lista wyłączonych funkcji grupy; pusta = wszystko włączone. */
export const disabledFeaturesSchema = z.array(appFeatureIdSchema)

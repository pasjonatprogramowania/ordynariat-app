/**
 * Publiczne API `packages/ui` - wspólna warstwa UI obu aplikacji.
 *
 * Komponenty zbudowane na Quasarze (ADR-0015). Styl pochodzi wyłącznie
 * z Quasara - pakiet nie zawiera własnych reguł CSS.
 */
export { default as AppShell } from './components/AppShell.vue'
export { default as EmptyState } from './components/EmptyState.vue'
export { default as ListSkeleton } from './components/ListSkeleton.vue'
export { default as ChordDiagram } from './components/ChordDiagram.vue'
export { default as RichText } from './components/RichText.vue'
export { default as OtpCodeInput } from './components/OtpCodeInput.vue'
export { default as ResendCooldown } from './components/ResendCooldown.vue'
export { default as PilgrimageSwitcher } from './components/PilgrimageSwitcher.vue'
export { describeChord, normalizePolishChord, transposeChord, ukuleleShape } from './chords.js'
export type { ChordDescription, UkuleleShape } from './chords.js'
export { sanitizeRichText } from './utils/sanitizeHtml.js'
export { escapeHtml } from './utils/escapeText.js'
export {
  ordinariatBrand,
  ordinariatDarkBrand,
  ordinariatNotifyOptions,
  ordinariatDialogOptions,
} from './quasar-brand.js'

/**
 * Ścieżka do pliku ze zmiennymi SASS Quasara - jedynego miejsca zmiany
 * wyglądu (promień 0, krój Poppins). Używana w `vite.config` aplikacji
 * jako `quasar({ sassVariables: quasarSassVariables })`.
 */
export const quasarSassVariables = 'src/quasar-variables.sass'

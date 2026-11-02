/**
 * Drobne narzędzia wspólne dla obu aplikacji.
 * Bez zależności zewnętrznych i bez Vue.
 */

/**
 * Maskuje adres e-mail w logach: `j***@example.com` (AGENTS.md § 5, R-05).
 * Implementacja żyje w `logging/maskEmail.ts` - jedno źródło prawdy.
 */
export { maskEmail } from './logging/maskEmail.js'

/** Normalizuje tekst do wyszukiwania: bez wielkości liter i polskich znaków. */
export const normalizeSearchText = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')

/** Zamienia tekst na bezpieczny slug (adresy, nazwy plików). */
export const slugify = (value: string): string =>
  value
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

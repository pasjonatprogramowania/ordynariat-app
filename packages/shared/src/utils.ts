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

/**
 * Formatuje polski numer telefonu do `+48 XXX XXX XXX` (ADR-0044).
 * Akceptuje zapis z prefixem `+48`/`0048`, spacje, myślniki i nawiasy;
 * numer, którego nie da się złożyć z 9 cyfr, zwraca bez zmian.
 */
export const formatPhonePl = (value?: string | null): string => {
  const raw = (value ?? '').trim()
  if (!raw) return ''
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('0048')) digits = digits.slice(4)
  else if (digits.startsWith('48') && digits.length > 9) digits = digits.slice(2)
  else if (digits.startsWith('0') && digits.length === 10) digits = digits.slice(1)
  if (digits.length !== 9) return raw
  return `+48 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`
}

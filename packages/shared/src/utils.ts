/**
 * Drobne narzędzia wspólne dla obu aplikacji.
 * Bez zależności zewnętrznych i bez Vue.
 */

/**
 * Maskuje adres e-mail w logach: `j***@example.com` (AGENTS.md § 5).
 * Pełny adres w logu to wyciek danych osobowych.
 */
export const maskEmail = (email: string): string => {
  const at = email.indexOf('@')
  if (at <= 0) return '***'
  return `${email.slice(0, 1)}***${email.slice(at)}`
}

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

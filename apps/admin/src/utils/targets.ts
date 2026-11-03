/**
 * Wspólna logika wyboru pielgrzymek docelowych (ADR-0028).
 * Formularze treści tworzą rekord dla jednej lub wielu pielgrzymek naraz.
 */

/** Unikalne niepuste identyfikatory; pusta lista wraca do bieżącego kontekstu. */
export const resolveTargets = (selected: string[], fallback: string): string[] => {
  const seen = new Set<string>()
  for (const raw of selected ?? []) {
    const id = raw.trim()
    if (id && !seen.has(id)) seen.add(id)
  }
  const fallbackId = fallback.trim()
  if (seen.size === 0 && fallbackId) seen.add(fallbackId)
  return [...seen]
}

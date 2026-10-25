/** Logika formularza pielgrzymki (E3-06) - czysta, testowana bez Vue. */
import { slugify } from '@ordynariat/shared'

/** Slug z nazwy; przy kolizji dokłada `-2`, `-3`, ... (unikalny w bazie). */
export const uniqueSlug = (name: string, taken: readonly string[]): string => {
  const base = slugify(name) || 'pielgrzymka'
  if (!taken.includes(base)) return base
  let suffix = 2
  while (taken.includes(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

/** `null` = zakres poprawny; w przeciwnym razie klucz i18n błędu. */
export const dateRangeError = (startDate: string, endDate: string): string | null => {
  if (!startDate) return 'validation.startDate'
  if (!endDate) return 'validation.endDate'
  if (endDate < startDate) return 'validation.dateRange'
  return null
}

/** Kolejność statusów w filtrze listy pielgrzymek. */
export const PILGRIMAGE_STATUSES = ['draft', 'published', 'archived'] as const

/** Czy zmiana konfiguracji danych dotyczy już zebranych rekordów (ostrzeżenie). */
export const dataPolicyChangeNeedsWarning = (
  previous: { collectPesel: boolean },
  current: { collectPesel: boolean },
  participantsCount: number,
): boolean => participantsCount > 0 && previous.collectPesel !== current.collectPesel

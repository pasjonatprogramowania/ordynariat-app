/**
 * Formatowanie dat - jedyne źródło w panelu (decyzja: daty dzienne
 * DD.MM.YYYY, daty z czasem przez Intl 'pl-PL' - czytelne dla 30-70 lat).
 * Format techniczny YYYY-MM-DD nie trafia do UI (zostaje tylko
 * w `formatIsoDate` dla miejsc poza widokami).
 *
 * Daty bez czasu (`YYYY-MM-DD`) są formatowane bez konwersji strefy, żeby
 * dzień nie przesuwał się na urządzeniach za UTC.
 */
import { date } from 'quasar'
import { parseTimestamp } from '@ordynariat/shared'

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** ISO -> YYYY-MM-DD; myślnik, gdy brak lub data nieparsowalna. */
export const formatIsoDate = (value?: string | null): string => {
  if (!value) return '—'
  if (DATE_ONLY.test(value)) return value
  const parsed = parseTimestamp(value)
  if (!parsed) return '—'
  const formatted = date.formatDate(parsed, 'YYYY-MM-DD')
  return formatted === 'Invalid Date' ? '—' : formatted
}

/** ISO -> DD.MM.YYYY; myślnik, gdy brak lub data nieparsowalna. */
export const formatDayMonthYear = (value?: string | null): string => {
  if (!value) return '—'
  if (DATE_ONLY.test(value)) {
    const [year, month, day] = value.split('-')
    return `${day}.${month}.${year}`
  }
  const parsed = parseTimestamp(value)
  if (!parsed) return '—'
  const formatted = date.formatDate(parsed, 'DD.MM.YYYY')
  return !formatted || formatted === 'Invalid Date' ? '—' : formatted
}

/** ISO -> tekst PL przez Intl (np. "1 maj 2026, 14:30"); myślnik, gdy brak lub data nieparsowalna. */
export const formatDateTime = (value?: string | null): string => {
  const parsed = parseTimestamp(value)
  if (!parsed) return '—'
  return new Intl.DateTimeFormat('pl-PL', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Warsaw',
  }).format(parsed)
}

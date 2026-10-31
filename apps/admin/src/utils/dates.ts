/**
 * Formatowanie dat przez util Quasara (`date.formatDate`) - jedno miejsce
 * zamiast trzech lokalnych implementacji w widokach panelu.
 *
 * Daty bez czasu (`YYYY-MM-DD`) są formatowane bez konwersji strefy, żeby
 * dzień nie przesuwał się na urządzeniach za UTC.
 */
import { date } from 'quasar'

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** ISO -> YYYY-MM-DD; myślnik, gdy brak lub data nieparsowalna. */
export const formatIsoDate = (value?: string): string => {
  if (!value) return '—'
  if (DATE_ONLY.test(value)) return value
  const formatted = date.formatDate(value, 'YYYY-MM-DD')
  return formatted === 'Invalid Date' ? '—' : formatted
}

/** ISO -> DD.MM.YYYY; myślnik, gdy brak lub data nieparsowalna. */
export const formatDayMonthYear = (value?: string): string => {
  if (!value) return '—'
  if (DATE_ONLY.test(value)) {
    const [year, month, day] = value.split('-')
    return `${day}.${month}.${year}`
  }
  const formatted = date.formatDate(value, 'DD.MM.YYYY')
  return formatted === 'Invalid Date' ? '—' : formatted
}

/** ISO -> YYYY-MM-DD HH:mm; myślnik, gdy brak lub data nieparsowalna. */
export const formatDateTime = (value?: string): string => {
  if (!value) return '—'
  const formatted = date.formatDate(value, 'YYYY-MM-DD HH:mm')
  return formatted === 'Invalid Date' ? '—' : formatted
}

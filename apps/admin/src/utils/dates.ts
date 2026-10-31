/**
 * Formatowanie dat PocketBase (`YYYY-MM-DD HH:mm:ss.sssZ`) przez Quasar date util.
 * Wartości w formularzach pozostają w formacie API - formatujemy tylko widok.
 */
import { date } from 'quasar'

export const parsePbDate = (value?: string | null): Date | null => {
  if (!value) return null
  const parsed = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export const formatDate = (value?: string | null): string => {
  const parsed = parsePbDate(value)
  return parsed ? date.formatDate(parsed, 'DD.MM.YYYY') : '—'
}

export const formatDateTime = (value?: string | null): string => {
  const parsed = parsePbDate(value)
  return parsed ? date.formatDate(parsed, 'DD.MM.YYYY HH:mm') : '—'
}

export const formatTime = (value?: string | null): string => {
  const parsed = parsePbDate(value)
  return parsed ? date.formatDate(parsed, 'HH:mm') : '—'
}

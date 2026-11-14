/** Terminy RODO (E3-14) - czysta logika licznika 30 dni. */
import { parseTimestamp } from '@ordynariat/shared'

const DAY_MS = 24 * 60 * 60 * 1000

/** Dni do terminu; wartość ujemna = po terminie. Zły format = 0 dni (po terminie). */
export const daysLeft = (requestedAt: string, now = Date.now()): number => {
  const requested = parseTimestamp(requestedAt)?.getTime() ?? Number.NaN
  if (Number.isNaN(requested)) return 0
  return 30 - Math.floor((now - requested) / DAY_MS)
}

/** Wiersz wymaga wyróżnienia po 20 dniach albo po terminie. */
export const requestSeverity = (days: number): 'ok' | 'warning' | 'error' => {
  if (days < 0) return 'error'
  if (days <= 10) return 'warning'
  return 'ok'
}

/** Usuwa znaczniki HTML - modlitwy zapisujemy jako czysty tekst (AGENTS.md § 5). */
export const stripHtml = (value: string): string =>
  value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

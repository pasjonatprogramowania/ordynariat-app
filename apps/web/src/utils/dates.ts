/**
 * Formatowanie dat przez util Quasara (`date.formatDate`) z polskimi nazwami
 * miesięcy i dni tygodnia.
 */
import { date } from 'quasar'

const PL_DATE = {
  days: ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'],
  daysShort: ['ndz.', 'pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.'],
  months: [
    'stycznia',
    'lutego',
    'marca',
    'kwietnia',
    'maja',
    'czerwca',
    'lipca',
    'sierpnia',
    'września',
    'października',
    'listopada',
    'grudnia',
  ],
  monthsShort: ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'],
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** ISO -> "15 sierpnia 2026, sobota"; pusty tekst, gdy brak lub data nieprawidłowa. */
export const formatPlanDayDate = (value?: string): string => {
  if (!value) return ''
  const normalized = DATE_ONLY.test(value) ? `${value}T12:00:00` : value
  return date.formatDate(normalized, 'D MMMM YYYY, dddd', PL_DATE) ?? ''
}

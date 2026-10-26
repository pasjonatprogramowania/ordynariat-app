/** Polskie reguły formatowania współdzielone przez aplikacje (ADR-0008 pkt 5-6). */

/** Reguła mnogości CLDR dla języka polskiego (one/few/many/other). */
export const polishPluralRule = (choice: number, choicesLength: number): number => {
  if (choice === 1) return 0
  const n = Math.abs(Math.floor(choice))
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 1
  if (choicesLength < 4) return 2
  if (!Number.isInteger(choice)) return 3
  return 2
}

/** Formaty daty i liczby dla `datetimeFormats` / `numberFormats` vue-i18n. */
export const polishDateTimeFormats = {
  short: { dateStyle: 'medium', timeStyle: 'short' },
} as const

export const polishNumberFormats = {
  decimal: { style: 'decimal', minimumFractionDigits: 1, maximumFractionDigits: 3 },
} as const

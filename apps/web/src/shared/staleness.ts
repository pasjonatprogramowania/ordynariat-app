/**
 * Czytelny wiek danych z cache (P-07, ADR-0005 § 8).
 *
 * Zwraca pusty string dla braku danych - pasek nie pokazuje wtedy czasu.
 * Godziny prezentowane są w czasie lokalnym użytkownika (znaczniki w UTC).
 */
export const formatStaleness = (savedAt: string | null, now: Date, locale: string): string => {
  if (!savedAt) return ''
  const saved = new Date(savedAt)
  if (Number.isNaN(saved.getTime())) return ''

  const diffMs = now.getTime() - saved.getTime()
  if (diffMs < 0) return ''
  if (diffMs < 60_000) return 'przed chwilą'
  if (diffMs < 60 * 60_000) return `${Math.floor(diffMs / 60_000)} min temu`

  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(saved)
  const sameDay =
    saved.getFullYear() === now.getFullYear() &&
    saved.getMonth() === now.getMonth() &&
    saved.getDate() === now.getDate()
  if (sameDay) return `dane z ${time}`

  const date = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }).format(saved)
  return `dane z ${date}, ${time}`
}

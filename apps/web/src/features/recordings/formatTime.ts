/**
 * Formatuje czas w sekundach jako `m:ss`, a od godziny jako `h:mm:ss`.
 * Wartości niepoprawne (NaN, nieskończoność, ujemne) traktuje jak zero.
 */
export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const ss = String(secs).padStart(2, '0')
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`
  return `${minutes}:${ss}`
}

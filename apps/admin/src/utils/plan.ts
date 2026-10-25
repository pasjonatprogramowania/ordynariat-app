/**
 * Czas w planie (E3-09): w modelu wyłącznie ISO/UTC, w formularzu
 * data + godzina lokalna. Konwersja w jednym miejscu, testowana.
 */
const pad = (value: number): string => String(value).padStart(2, '0')

/** `date` (RRRR-MM-DD) + `time` (HH:MM) -> ISO UTC. */
export const combineDateAndTime = (date: string, time: string): string => {
  if (!date || !time) return ''
  const [hoursText, minutesText] = time.split(':')
  const hours = Number(hoursText)
  const minutes = Number(minutesText)
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return ''
  const local = new Date(`${date}T${pad(hours)}:${pad(minutes)}:00`)
  return Number.isNaN(local.getTime()) ? '' : local.toISOString()
}

/** ISO UTC -> godzina lokalna `HH:MM` do pola formularza. */
export const localTimeFromIso = (iso: string | undefined): string => {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** ISO UTC -> data lokalna `RRRR-MM-DD`. */
export const localDateFromIso = (iso: string | undefined): string => {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Zakres współrzędnych (E3-09/E3-10) - `null` = poprawne. */
export const coordinatesError = (lat: number | null, lng: number | null): string | null => {
  if (lat === null || Number.isNaN(lat) || lat < -90 || lat > 90) return 'validation.lat'
  if (lng === null || Number.isNaN(lng) || lng < -180 || lng > 180) return 'validation.lng'
  return null
}

/** Koniec musi być po początku; `null` = brak daty końca jest dozwolony. */
export const timeRangeError = (startAt: string, endAt: string | undefined): string | null => {
  if (!endAt) return null
  if (!startAt) return 'validation.startAt'
  return endAt <= startAt ? 'validation.endAt' : null
}

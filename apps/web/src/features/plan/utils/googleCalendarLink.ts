/**
 * Link „Dodaj do Google Calendar" dla pojedynczego wydarzenia (E5, C-02).
 *
 * Link jest budowany wyłącznie przez `URLSearchParams` — znaki `&`, `#`
 * i polskie diakrytyki nie psują zapytania. Żadne żądanie do Google nie
 * powstaje przy budowie adresu; dane opuszczają system dopiero po kliknięciu.
 */
import { EVENT_FALLBACK_DURATION_MINUTES } from '@ordynariat/shared'
import type { PilgrimageEvent } from '@ordynariat/shared'

const GOOGLE_CALENDAR_BASE = 'https://calendar.google.com/calendar/render'

const pad = (value: number, length = 2): string => String(value).padStart(length, '0')

/** Data w formacie Google `YYYYMMDDTHHMMSSZ` (zawsze UTC, ADR-0005 § 8). */
const toGoogleDate = (value: string): string => {
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) throw new Error(`Niepoprawna data wydarzenia: ${value}`)
  const date = new Date(parsed)
  return (
    `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  )
}

/**
 * Buduje adres formularza Google Calendar (`action=TEMPLATE`).
 * Brak `endsAt` oznacza koniec = start + `EVENT_FALLBACK_DURATION_MINUTES`
 * (ta sama reguła co `FALLBACK_DURATION_MINUTES` na serwerze).
 * Opis nie zawiera danych kontaktowych ani grup (minimalizacja, ADR-0010 § 2).
 */
export const buildGoogleCalendarUrl = (event: PilgrimageEvent, calendarName: string): string => {
  const startMs = Date.parse(event.startsAt)
  if (Number.isNaN(startMs)) throw new Error(`Niepoprawna data wydarzenia: ${event.startsAt}`)
  const endMs = event.endsAt != null ? Date.parse(event.endsAt) : Number.NaN
  const end = Number.isNaN(endMs)
    ? new Date(startMs + EVENT_FALLBACK_DURATION_MINUTES * 60_000).toISOString()
    : (event.endsAt as string)

  const location = [event.placeName?.trim(), event.address?.trim()].filter(Boolean).join(', ')

  const detailLines: string[] = []
  if (event.description?.trim()) detailLines.push(event.description.trim())
  for (const tip of event.tips ?? []) {
    if (tip.trim()) detailLines.push(`- ${tip.trim()}`)
  }
  if (calendarName.trim()) detailLines.push(calendarName.trim())

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${toGoogleDate(event.startsAt)}/${toGoogleDate(end)}`,
  })
  if (location) params.set('location', location)
  if (detailLines.length > 0) params.set('details', detailLines.join('\n'))

  return `${GOOGLE_CALENDAR_BASE}?${params.toString()}`
}

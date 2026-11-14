/**
 * Testy budowy linku Google Calendar (E5, C-02) — w tym negatywny prywatności.
 */
import { describe, expect, it } from 'vitest'
import type { PilgrimageEvent } from '@ordynariat/shared'
import { buildGoogleCalendarUrl } from '../googleCalendarLink'

const baseEvent: PilgrimageEvent = {
  id: 'evt1',
  pilgrimage: 'p1',
  day: 'd1',
  slug: 'msza-poranna',
  title: 'Msza poranna',
  type: 'mass',
  startsAt: '2027-08-15T04:00:00.000Z',
  endsAt: '2027-08-15T05:30:00.000Z',
  placeName: 'Jasna Góra',
  address: 'ul. Klasztorna 1',
}

describe('buildGoogleCalendarUrl', () => {
  it('buduje poprawny zakres dat w UTC', () => {
    const url = new URL(buildGoogleCalendarUrl(baseEvent, 'Pielgrzymka 2027'))
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render')
    expect(url.searchParams.get('action')).toBe('TEMPLATE')
    expect(url.searchParams.get('dates')).toBe('20270815T040000Z/20270815T053000Z')
  })

  it('bez endsAt przyjmuje koniec = start + 60 minut', () => {
    const url = new URL(buildGoogleCalendarUrl({ ...baseEvent, endsAt: undefined }, 'Pielgrzymka'))
    expect(url.searchParams.get('dates')).toBe('20270815T040000Z/20270815T050000Z')
  })

  it('znaki specjalne i nowa linia nie psują adresu', () => {
    const title = 'Msza & "święto" #1'
    const description = 'Pierwsza linia\nDruga linia'
    const url = new URL(buildGoogleCalendarUrl({ ...baseEvent, title, description }, 'Pielgrzymka'))
    expect(url.searchParams.get('text')).toBe(title)
    expect(url.searchParams.get('details')).toContain(description)
    expect(url.searchParams.get('details')).toContain('Pielgrzymka')
  })

  it('bez miejsca pomija parametr location', () => {
    const url = new URL(
      buildGoogleCalendarUrl({ ...baseEvent, placeName: undefined, address: undefined }, 'P'),
    )
    expect(url.searchParams.has('location')).toBe(false)
  })

  it('negatywny (prywatność): link nie zawiera e-maila ani telefonu z pól kontaktowych', () => {
    const url = new URL(
      buildGoogleCalendarUrl(
        {
          ...baseEvent,
          description: 'Zapraszamy wszystkich pielgrzymów.',
          contactName: 'Jan Przykładowy',
          contactPhone: '600100200',
          contactRole: 'Koordynator',
          groups: ['g1'],
        },
        'Pielgrzymka',
      ),
    )
    const visible = [
      url.searchParams.get('text'),
      url.searchParams.get('details'),
      url.searchParams.get('location'),
    ]
      .filter(Boolean)
      .join('\n')
    expect(visible).not.toContain('600100200')
    expect(visible).not.toContain('Jan Przykładowy')
    expect(visible).not.toMatch(/\d{9}/)
  })

  it('obsługuje format PocketBase ze spacją (Safari-safe) oraz zwraca pusty string przy błędnej dacie', () => {
    const url = new URL(
      buildGoogleCalendarUrl(
        {
          ...baseEvent,
          startsAt: '2027-08-15 04:00:00.000Z',
          endsAt: '2027-08-15 05:30:00.000Z',
        },
        'Pielgrzymka',
      ),
    )
    expect(url.searchParams.get('dates')).toBe('20270815T040000Z/20270815T053000Z')
    expect(buildGoogleCalendarUrl({ ...baseEvent, startsAt: 'invalid-date' }, 'Pielgrzymka')).toBe('')
  })
})

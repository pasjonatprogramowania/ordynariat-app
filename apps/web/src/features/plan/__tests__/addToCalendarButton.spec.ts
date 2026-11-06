/**
 * Testy przycisku „Dodaj do kalendarza" (E5, C-02) — w tym negatywny:
 * brak adresu `.ics` nie renderuje `href` ani nie wykonuje żądań.
 *
 * Quasar: plugin daje `$q`, komponenty rejestrujemy jawnie (w Vitest nie
 * działa auto-import z `@quasar/vite-plugin`). Menu otwiera klik.
 */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { QBtn, QItem, QItemSection, QList, QMenu, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PilgrimageEvent } from '@ordynariat/shared'
import AddToCalendarButton from '../components/AddToCalendarButton.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      calendar: {
        addToCalendar: 'Dodaj do kalendarza',
        downloadIcs: 'Pobierz plik .ics',
        google: 'Dodaj do Google Calendar',
        googleNotice: 'Otworzy się Google Calendar — dane wydarzenia zostaną przesłane do Google.',
        assumedDuration: 'Przyjęto czas trwania 1 godzina',
        feedUnavailable: 'Adres kalendarza jest chwilowo niedostępny. Spróbuj ponownie później.',
        feedUnavailableInApp: 'Adres kalendarza jest lokalny. Otwórz go w wersji webowej.',
      },
    },
  },
})

const baseEvent: PilgrimageEvent = {
  id: 'e1',
  pilgrimage: 'p1',
  day: 'd1',
  slug: 'msza-poranna',
  title: 'Msza poranna',
  type: 'mass',
  startsAt: '2027-08-15T04:00:00.000Z',
  endsAt: '2027-08-15T05:30:00.000Z',
  placeName: 'Jasna Góra',
}

/** Montuje przycisk i otwiera menu klikiem (treść menu żyje w portalu `body`). */
const mountOpenButton = async (props: {
  event: PilgrimageEvent
  icsUrl: string | null
  googleUrl: string
}): Promise<VueWrapper> => {
  const wrapper = mount(AddToCalendarButton, {
    props,
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QMenu, QList, QItem, QItemSection },
    },
  })
  await wrapper.find('[data-testid="event-add-calendar"]').trigger('click')
  await flushPromises()
  return wrapper
}

const byTestId = (id: string): Element | null => document.body.querySelector(`[data-testid="${id}"]`)

afterEach(() => {
  document.body.innerHTML = ''
  delete (window as Window & { cordova?: unknown }).cordova
  vi.restoreAllMocks()
})

describe('AddToCalendarButton', () => {
  it('renderuje dwie pozycje menu z poprawnymi adresami i nie wykonuje żądań', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const icsUrl = 'https://api.example.org/api/ordynariat/ical/tok/event/e1.ics'
    const googleUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Msza'
    const wrapper = await mountOpenButton({ event: baseEvent, icsUrl, googleUrl })

    const ics = byTestId('event-add-calendar-ics')
    const google = byTestId('event-add-calendar-google')
    expect(ics?.getAttribute('href')).toBe(icsUrl)
    expect(ics?.hasAttribute('download')).toBe(true)
    expect(google?.getAttribute('href')).toBe(googleUrl)
    expect(google?.getAttribute('target')).toBe('_blank')
    expect(google?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(fetchSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('pokazuje informację RODO pod pozycją Google', async () => {
    const wrapper = await mountOpenButton({
      event: baseEvent,
      icsUrl: 'https://x/e1.ics',
      googleUrl: 'https://g/',
    })
    expect(byTestId('calendar-google-notice')?.textContent).toContain('Google Calendar')
    wrapper.unmount()
  })

  it('pokazuje założony czas trwania tylko dla wydarzenia bez końca', async () => {
    const withoutEnd = await mountOpenButton({
      event: { ...baseEvent, endsAt: undefined },
      icsUrl: 'https://x/e1.ics',
      googleUrl: 'https://g/',
    })
    expect(byTestId('calendar-assumed-duration')?.textContent).toContain('1 godzina')
    withoutEnd.unmount()
    document.body.innerHTML = ''

    const withEnd = await mountOpenButton({
      event: baseEvent,
      icsUrl: 'https://x/e1.ics',
      googleUrl: 'https://g/',
    })
    expect(byTestId('calendar-assumed-duration')).toBeNull()
    withEnd.unmount()
  })

  it('Cordova: .ics otwiera w systemie bez atrybutu download', async () => {
    ;(window as Window & { cordova?: unknown }).cordova = {}
    const icsUrl = 'https://api.example.org/api/ordynariat/ical/tok/event/e1.ics'
    const wrapper = await mountOpenButton({
      event: baseEvent,
      icsUrl,
      googleUrl: 'https://g/',
    })

    const ics = byTestId('event-add-calendar-ics')
    expect(ics?.getAttribute('href')).toBe(icsUrl)
    expect(ics?.hasAttribute('download')).toBe(false)
    expect(ics?.getAttribute('target')).toBe('_blank')
    wrapper.unmount()
  })

  it('negatywny: icsUrl null — brak href, pozycja nieaktywna, zero żądań', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const wrapper = await mountOpenButton({ event: baseEvent, icsUrl: null, googleUrl: 'https://g/' })

    const ics = byTestId('event-add-calendar-ics')
    expect(ics).not.toBeNull()
    expect(ics?.getAttribute('href')).toBeNull()
    expect(ics?.getAttribute('aria-disabled')).toBe('true')
    expect(byTestId('event-add-calendar-google')?.getAttribute('href')).toBe('https://g/')
    expect(fetchSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

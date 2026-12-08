/**
 * Testy karty subskrypcji kalendarza (E5, C-01) — w tym negatywny:
 * odrzucone kopiowanie pokazuje ostrzeżenie zamiast rzucać wyjątek.
 *
 * Quasar: plugin daje `$q`, komponenty rejestrujemy jawnie (w Vitest nie
 * działa auto-import z `@quasar/vite-plugin`). `Notify.create` jest atrapą.
 */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { QBtn, QCard, QInput, QItem, QItemLabel, QItemSection, QList, QMenu, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@ordynariat/shared'
import CalendarFeedCard from '../components/CalendarFeedCard.vue'
import { resetCalendarFeedForTests } from '../composables/useCalendarFeed'

const feedUrlMock = vi.hoisted(() => vi.fn())
const notifyCreateMock = vi.hoisted(() => vi.fn())
const clipboardWriteMock = vi.hoisted(() => vi.fn())

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({
    isAuthenticated: true,
    loadRepos: async () => ({
      calendar: {
        feedUrl: feedUrlMock,
        eventIcsUrl: (feed: string, id: string): string =>
          `${feed.slice(0, -'/feed.ics'.length)}/event/${encodeURIComponent(id)}.ics`,
      },
    }),
  }),
}))

// Toast kopiowania idzie przez `Notify.create` (useClipboard, ADR-0066).
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: notifyCreateMock } }
})

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      calendar: {
        title: 'Plan w kalendarzu',
        subscriptionHint: 'Dodaj plan pielgrzymki do kalendarza telefonu.',
        copyLink: 'Kopiuj adres kalendarza',
        copied: 'Skopiowano adres kalendarza',
        copyFailed: 'Nie udało się skopiować. Zaznacz adres i skopiuj go ręcznie.',
        refreshHint: 'Kalendarz odświeża plan co kilka godzin.',
        addToCalendar: 'Dodaj do kalendarza',
        subscribe: 'Subskrybuj w kalendarzu',
        subscribeHint: 'Kalendarz doda plan i będzie go odświeżał.',
        downloadPlan: 'Pobierz plan jako plik .ics',
        google: 'Dodaj do Google Calendar',
        feedUnavailable: 'Adres kalendarza jest chwilowo niedostępny.',
        cordovaHint: 'W aplikacji Android użyj Google Calendar albo pliku .ics.',
        feedUnavailableInApp: 'Adres kalendarza jest lokalny. Otwórz go w wersji webowej.',
      },
    },
  },
})

const FEED_URL = 'https://api.example.org/api/ordynariat/ical/tok123/feed.ics'

const mountCard = (): VueWrapper =>
  mount(CalendarFeedCard, {
    props: { pilgrimageId: 'p1' },
    global: {
      plugins: [Quasar, i18n],
      components: { QCard, QInput, QBtn, QMenu, QList, QItem, QItemSection, QItemLabel },
    },
  })

beforeEach(() => {
  // Test nie może zależeć od lokalnego `.env`: bez tego origin API równa się
  // originowi strony i `resolveFeedOrigin` podmienia adres na localhost.
  vi.stubEnv('VITE_PB_URL', 'https://api.example.org')
  vi.stubEnv('VITE_PUBLIC_FEED_ORIGIN', '')
  resetCalendarFeedForTests()
  feedUrlMock.mockReset()
  notifyCreateMock.mockReset()
  clipboardWriteMock.mockReset()
  feedUrlMock.mockResolvedValue(ok(FEED_URL))
  clipboardWriteMock.mockResolvedValue(undefined)
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText: clipboardWriteMock },
    configurable: true,
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  delete (window as Window & { cordova?: unknown }).cordova
  document.body.innerHTML = ''
})

describe('CalendarFeedCard', () => {
  it('pobiera adres raz i pokazuje go w polu tylko do odczytu', async () => {
    const wrapper = mountCard()
    await flushPromises()

    expect(feedUrlMock).toHaveBeenCalledTimes(1)
    expect(feedUrlMock).toHaveBeenCalledWith('p1')
    const root = wrapper.find('[data-testid="calendar-feed-url"]')
    expect((root.element as HTMLInputElement).value).toBe(FEED_URL)
    expect(wrapper.find('[data-testid="calendar-refresh-hint"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('w APK używa publicznego originu feedu zamiast localhost', async () => {
    vi.stubEnv('VITE_PB_URL', 'http://10.0.2.2:8080')
    vi.stubEnv('VITE_PUBLIC_FEED_ORIGIN', 'https://pielgrzymka.example.org')
    feedUrlMock.mockResolvedValue(ok('http://localhost/api/ordynariat/ical/tok123/feed.ics'))

    const wrapper = mountCard()
    await flushPromises()

    const root = wrapper.find('[data-testid="calendar-feed-url"]')
    expect((root.element as HTMLInputElement).value).toBe(
      'https://pielgrzymka.example.org/api/ordynariat/ical/tok123/feed.ics',
    )
    wrapper.unmount()
  })

  it('kopiowanie pokazuje powiadomienie, że adres kalendarza został skopiowany', async () => {
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.find('[data-testid="calendar-feed-copy"]').trigger('click')
    await flushPromises()

    expect(clipboardWriteMock).toHaveBeenCalledWith(FEED_URL)
    expect(notifyCreateMock).toHaveBeenCalledTimes(1)
    expect(notifyCreateMock).toHaveBeenCalledWith({
      type: 'positive',
      message: 'Skopiowano adres kalendarza',
      position: 'top',
    })
    wrapper.unmount()
  })

  it('przepisuje loopbackowy VITE_PB_URL na origin strony z sieci lokalnej', async () => {
    vi.stubEnv('VITE_PB_URL', 'http://localhost:8080')
    vi.stubEnv('VITE_PUBLIC_FEED_ORIGIN', '')
    vi.stubGlobal('location', { origin: 'http://192.168.1.50:8080' })
    feedUrlMock.mockResolvedValue(ok('http://localhost:8080/api/ordynariat/ical/tok123/feed.ics'))

    const wrapper = mountCard()
    await flushPromises()

    const root = wrapper.find('[data-testid="calendar-feed-url"]')
    expect((root.element as HTMLInputElement).value).toBe(
      'http://192.168.1.50:8080/api/ordynariat/ical/tok123/feed.ics',
    )
    wrapper.unmount()
  })

  it('negatywny: brak schowka i brak execCommand — pudło, NIE sukces', async () => {
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    })
    const docAsRecord = document as unknown as Record<string, unknown>
    const origExecCommand = docAsRecord.execCommand
    docAsRecord.execCommand = undefined
    try {
      const wrapper = mountCard()
      await flushPromises()

      await expect(
        wrapper.find('[data-testid="calendar-feed-copy"]').trigger('click'),
      ).resolves.toBeUndefined()
      await flushPromises()

      expect(clipboardWriteMock).not.toHaveBeenCalled()
      expect(notifyCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'warning', message: expect.stringContaining('kopiować') }),
      )
      expect(wrapper.find('[data-testid="calendar-feed-error"]').exists()).toBe(false)
      wrapper.unmount()
    } finally {
      docAsRecord.execCommand = origExecCommand
    }
  })

  it('negatywny: odrzucony schowek — ostrzeżenie, brak wyjątku', async () => {
    clipboardWriteMock.mockRejectedValue(new Error('denied'))
    const wrapper = mountCard()
    await flushPromises()

    await expect(wrapper.find('[data-testid="calendar-feed-copy"]').trigger('click')).resolves.toBeUndefined()
    await flushPromises()

    expect(clipboardWriteMock).toHaveBeenCalledWith(FEED_URL)
    expect(notifyCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning', message: expect.stringContaining('kopiować') }),
    )
    expect(wrapper.find('[data-testid="calendar-feed-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('menu „Dodaj do kalendarza”: subskrypcja webcal, Google i plik .ics', async () => {
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.find('[data-testid="calendar-feed-add"]').trigger('click')
    await flushPromises()

    const webcal = document.body.querySelector('[data-testid="calendar-feed-webcal"]')
    expect(webcal?.getAttribute('href')).toBe('webcal://api.example.org/api/ordynariat/ical/tok123/feed.ics')

    const google = document.body.querySelector('[data-testid="calendar-feed-google"]')
    expect(decodeURIComponent(google?.getAttribute('href') ?? '')).toContain(
      'webcal://api.example.org/api/ordynariat/ical/tok123/feed.ics',
    )

    const download = document.body.querySelector('[data-testid="calendar-feed-download"]')
    expect(download?.getAttribute('href')).toBe(FEED_URL)
    expect(download?.getAttribute('download')).toBe('plan-pielgrzymki.ics')

    wrapper.unmount()
  })

  it('Cordova: ukrywa webcal, .ics otwiera w systemie bez atrybutu download', async () => {
    ;(window as Window & { cordova?: unknown }).cordova = {}
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.find('[data-testid="calendar-feed-add"]').trigger('click')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="calendar-feed-webcal"]')).toBeNull()
    const download = document.body.querySelector('[data-testid="calendar-feed-download"]')
    expect(download?.getAttribute('href')).toBe(FEED_URL)
    expect(download?.hasAttribute('download')).toBe(false)
    expect(download?.getAttribute('target')).toBe('_blank')
    expect(document.body.querySelector('[data-testid="calendar-cordova-hint"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('Cordova z lokalnym feedem: żadna akcja nie prowadzi do localhost', async () => {
    ;(window as Window & { cordova?: unknown }).cordova = {}
    feedUrlMock.mockResolvedValue(ok('http://localhost:8090/api/ordynariat/ical/tok/feed.ics'))
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.find('[data-testid="calendar-feed-add"]').trigger('click')
    await flushPromises()

    const download = document.body.querySelector('[data-testid="calendar-feed-download"]')
    const google = document.body.querySelector('[data-testid="calendar-feed-google"]')
    const downloadHref = download?.getAttribute('href') ?? ''
    const googleHref = google?.getAttribute('href') ?? ''
    expect(downloadHref).not.toContain('localhost')
    expect(googleHref).not.toContain('localhost')
    wrapper.unmount()
  })
})

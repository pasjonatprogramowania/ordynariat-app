/**
 * Testy karty subskrypcji kalendarza (E5, C-01) — w tym negatywny:
 * odrzucone kopiowanie pokazuje ostrzeżenie zamiast rzucać wyjątek.
 *
 * Quasar: plugin daje `$q`, komponenty rejestrujemy jawnie (w Vitest nie
 * działa auto-import z `@quasar/vite-plugin`). `Notify.create` jest atrapą.
 */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { QBtn, QCard, QInput, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

vi.mock('quasar', async (importOriginal) => {
  const mod = await importOriginal<typeof import('quasar')>()
  return { ...mod, Notify: { create: notifyCreateMock } }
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
        feedUnavailable: 'Adres kalendarza jest chwilowo niedostępny.',
      },
    },
  },
})

const FEED_URL = 'https://api.example.org/api/ordynariat/ical/tok123/feed.ics'

const mountCard = (): VueWrapper =>
  mount(CalendarFeedCard, {
    props: { pilgrimageId: 'p1' },
    global: { plugins: [Quasar, i18n], components: { QCard, QInput, QBtn } },
  })

beforeEach(() => {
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

  it('kopiowanie woła schowek i pokazuje potwierdzenie', async () => {
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.find('[data-testid="calendar-feed-copy"]').trigger('click')
    await flushPromises()

    expect(clipboardWriteMock).toHaveBeenCalledWith(FEED_URL)
    expect(notifyCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'positive', message: 'Skopiowano adres kalendarza' }),
    )
    wrapper.unmount()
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
})

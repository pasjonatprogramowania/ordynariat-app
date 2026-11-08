/**
 * Wylogowanie z szuflady: czyści sesję i ląduje na publicznym ekranie logowania,
 * nie na trasie wymagającej auth (strażnik nie musi odbijać z `?redirect=`).
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemSection,
  QList,
  QSeparator,
  Quasar,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import pl from '@/locales/pl.json'
import NavDrawer from '../NavDrawer.vue'

const logoutMock = vi.fn()
const pushMock = vi.fn()

const sessionState = reactive({ isAuthenticated: true, logout: logoutMock })

vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => ({ anonymousEnabled: false }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: pushMock }) }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const byText = (selector: string, text: string): Element | undefined =>
  Array.from(document.body.querySelectorAll(selector)).find((el) => (el.textContent ?? '').includes(text))

beforeEach(() => {
  sessionState.isAuthenticated = true
  logoutMock.mockClear()
  pushMock.mockClear()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('NavDrawer: wylogowanie', () => {
  it('czyści sesję i prowadzi na publiczne logowanie', async () => {
    mount(NavDrawer, {
      attachTo: document.body,
      global: {
        plugins: [Quasar, i18n],
        components: {
          QBtn,
          QCard,
          QCardActions,
          QCardSection,
          QDialog,
          QIcon,
          QItem,
          QItemSection,
          QList,
          QSeparator,
        },
      },
    })
    await flushPromises()

    byText('.q-item', 'Wyloguj')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    await flushPromises()

    const confirm = byText('.q-dialog .q-btn', 'Wyloguj')
    expect(confirm).not.toBeUndefined()
    confirm?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    await flushPromises()

    expect(logoutMock).toHaveBeenCalledTimes(1)
    expect(pushMock).toHaveBeenCalledTimes(1)
    expect(pushMock).toHaveBeenCalledWith({ name: 'logowanie' })
  })
})

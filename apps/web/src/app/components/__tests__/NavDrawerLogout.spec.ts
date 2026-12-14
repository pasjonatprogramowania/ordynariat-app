/**
 * Wylogowanie z szuflady: czyści sesję i ląduje na publicznym ekranie logowania,
 * nie na trasie wymagającej auth (strażnik nie musi odbijać z `?redirect=`).
 */
import type { VueWrapper } from '@vue/test-utils'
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
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import pl from '@/locales/pl.json'
import NavDrawer from '../NavDrawer.vue'

const logoutMock = vi.fn()
const handoffToAdminMock = vi.fn()
const stopRealtimeMock = vi.fn()
const resetStateMock = vi.fn()
const pushMock = vi.fn()
const replaceMock = vi.fn()

const sessionState = reactive({
  isAuthenticated: true,
  isStaff: false,
  logout: logoutMock,
  handoffToAdmin: handoffToAdminMock,
})

vi.mock('@/stores/chat', () => ({
  useChatStore: () => ({ stopRealtime: stopRealtimeMock, resetState: resetStateMock }),
}))
vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => ({ anonymousEnabled: false }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: pushMock, replace: replaceMock }) }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const byText = (selector: string, text: string): Element | undefined =>
  Array.from(document.body.querySelectorAll(selector)).find((el) => (el.textContent ?? '').includes(text))

let wrapper: VueWrapper | null = null

beforeEach(() => {
  sessionState.isAuthenticated = true
  sessionState.isStaff = false
  logoutMock.mockClear()
  handoffToAdminMock.mockClear()
  stopRealtimeMock.mockClear()
  resetStateMock.mockClear()
  pushMock.mockClear()
  replaceMock.mockClear()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

const mountDrawer = async (): Promise<VueWrapper> => {
  const mounted = mount(NavDrawer, {
    attachTo: document.body,
    global: {
      // Szuflada czyta kolejność z store `menuTabs` (ADR-0074), więc potrzebuje Pinii.
      plugins: [Quasar, i18n, createPinia()],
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
  return mounted
}

describe('NavDrawer: wylogowanie', () => {
  it('czyści sesję i prowadzi na publiczne logowanie', async () => {
    wrapper = await mountDrawer()

    byText('.q-item', 'Wyloguj')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    await flushPromises()

    const confirm = byText('.q-dialog .q-btn', 'Wyloguj')
    expect(confirm).not.toBeUndefined()
    confirm?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    await flushPromises()

    expect(stopRealtimeMock).toHaveBeenCalledTimes(1)
    expect(resetStateMock).toHaveBeenCalledTimes(1)
    expect(logoutMock).toHaveBeenCalledTimes(1)
    expect(replaceMock).toHaveBeenCalledTimes(1)
    expect(replaceMock).toHaveBeenCalledWith({ name: 'logowanie' })
  })
})

describe('NavDrawer: instalacja aplikacji', () => {
  it('pokazuje pozycję prowadzącą do instrukcji instalacji', async () => {
    wrapper = await mountDrawer()

    const item = wrapper.get('[data-testid="nav-install"]')
    expect(item.text()).toContain('Zainstaluj aplikację')
  })
})

describe('NavDrawer: powrót do panelu organizatora (ADR-0090)', () => {
  it('ukrywa skrót dla zwykłego pielgrzyma, a dla personelu przekazuje sesję do panelu', async () => {
    wrapper = await mountDrawer()
    expect(wrapper.find('[data-testid="nav-admin-panel"]').exists()).toBe(false)

    sessionState.isStaff = true
    await flushPromises()

    const assign = vi.fn()
    vi.stubGlobal('location', { assign } as unknown as Location)
    try {
      await wrapper.get('[data-testid="nav-admin-panel"]').trigger('click')
      expect(handoffToAdminMock).toHaveBeenCalledTimes(1)
      expect(assign).toHaveBeenCalledWith('/admin/')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

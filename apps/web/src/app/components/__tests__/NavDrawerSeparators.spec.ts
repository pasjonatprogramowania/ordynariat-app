/**
 * Separatory między sekcjami szuflady (ADR-0074): tylko między sekcjami, które coś pokazują.
 * Ukrycia mogą opróżnić sekcję. Sekcja „ogólna” renderuje też „Zainstaluj aplikację” poza APK,
 * więc bez zakładek nadal liczy się jako pokazana.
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
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import pl from '@/locales/pl.json'
import { useMenuTabsStore } from '@/stores/menuTabs'
import NavDrawer from '../NavDrawer.vue'

const native = vi.hoisted(() => ({ inApp: false }))
const sessionState = reactive({ isAuthenticated: false, logout: () => undefined })

vi.mock('@ordynariat/shared/cordova/files', () => ({ isCordovaApp: () => native.inApp }))
vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined }) }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

let wrapper: VueWrapper | null = null

beforeEach(() => {
  localStorage.clear()
  native.inApp = false
  sessionState.isAuthenticated = false
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

/** Montuje szufladę z jedną Pinią, żeby test ukrywał pozycje tym samym store, którego czyta szuflada. */
const mountDrawer = async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  wrapper = mount(NavDrawer, {
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n, pinia],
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
  return { wrapper, menu: useMenuTabsStore(pinia) }
}

const separatorCount = (mounted: VueWrapper): number =>
  mounted.findAll('[data-testid="nav-drawer"] .q-separator').length

const hideSection = (menu: ReturnType<typeof useMenuTabsStore>, key: 'general' | 'pilgrimage'): void => {
  for (const tab of menu.settingsSections.find((section) => section.key === key)?.tabs ?? []) {
    menu.setHidden(tab.id, true)
  }
}

describe('NavDrawer: separatory między sekcjami (ADR-0074)', () => {
  it('domyślnie: separator między sekcjami i drugi przed ustawieniami', async () => {
    const { wrapper: mounted } = await mountDrawer()
    expect(separatorCount(mounted)).toBe(2)
  })

  it('ukrycie wszystkich pozycji sekcji niższej (pielgrzymki) zostawia tylko separator przed ustawieniami', async () => {
    const { wrapper: mounted, menu } = await mountDrawer()
    hideSection(menu, 'pilgrimage')
    await flushPromises()
    expect(menu.drawerSections.find((section) => section.key === 'pilgrimage')?.tabs).toHaveLength(0)
    expect(separatorCount(mounted)).toBe(1)
  })

  it('sekcja ogólna bez zakładek nadal liczy się jako pokazana, bo ma „Zainstaluj aplikację”', async () => {
    const { wrapper: mounted, menu } = await mountDrawer()
    hideSection(menu, 'general')
    await flushPromises()
    expect(menu.drawerSections.find((section) => section.key === 'general')?.tabs).toHaveLength(0)
    expect(mounted.find('[data-testid="nav-install"]').exists()).toBe(true)
    expect(separatorCount(mounted)).toBe(2)
  })

  it('w APK bez zakładek ogólnych nie ma „Zainstaluj” i separator między sekcjami znika', async () => {
    native.inApp = true
    const { wrapper: mounted, menu } = await mountDrawer()
    hideSection(menu, 'general')
    await flushPromises()
    expect(mounted.find('[data-testid="nav-install"]').exists()).toBe(false)
    expect(separatorCount(mounted)).toBe(1)
  })
})

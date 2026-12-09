import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QBtn, QIcon, QItem, QItemSection, QList, QToggle, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
import MenuTabsSettings from '../components/MenuTabsSettings.vue'

const session = reactive({ isAuthenticated: true })
const feedback = reactive({ anonymousEnabled: false })

vi.mock('@/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => feedback }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })
const KEY = 'ordynariat:menu-tabs:v1'
const GUEST_KEY = 'ordynariat:menu-tabs:guest:v1'

const mountSettings = async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MenuTabsSettings, {
    global: {
      plugins: [Quasar, i18n, pinia],
      components: { QBtn, QIcon, QItem, QItemSection, QList, QToggle },
    },
  })
  await flushPromises()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountSettings>>

const toggle = (wrapper: Wrapper, id: string) => wrapper.get(`[data-testid="settings-menu-${id}"]`)
const isChecked = (wrapper: Wrapper, id: string): boolean =>
  toggle(wrapper, id).attributes('aria-checked') === 'true'
const isDisabled = (wrapper: Wrapper, id: string): boolean =>
  toggle(wrapper, id).attributes('aria-disabled') === 'true'
/** Id wierszy w danej sekcji, w kolejności wyświetlania. */
const groupIds = (wrapper: Wrapper, group: 'general' | 'pilgrimage'): string[] =>
  wrapper
    .findAll(`[data-testid="settings-menu-group-${group}"] [data-testid^="reorder-row-"]`)
    .map((row) => (row.attributes('data-testid') ?? '').replace('reorder-row-', ''))

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  session.isAuthenticated = true
  feedback.anonymousEnabled = false
})

describe('MenuTabsSettings - sekcja Menu (ADR-0075)', () => {
  it('pokazuje wszystkie pozycje menu dostępne w sesji w dwóch sekcjach, w kolejności rejestru', async () => {
    const wrapper = await mountSettings()
    expect(groupIds(wrapper, 'general')).toEqual([
      'zapis',
      'moje-konto',
      'aktualnosci',
      'dokumenty',
      'nagrania',
      'dysk',
      'tlumacz',
      'msza',
      'asystent',
      'zapisane-offline',
      'kontakt',
    ])
    expect(groupIds(wrapper, 'pilgrimage')).toEqual(['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat'])
  })

  it('wyłączenie przełącznika ukrywa zakładkę w szufladzie i zapisuje wybór', async () => {
    const wrapper = await mountSettings()
    await toggle(wrapper, 'dokumenty').trigger('click')
    await flushPromises()
    expect(isChecked(wrapper, 'dokumenty')).toBe(false)
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null').hidden).toEqual(['dokumenty'])
  })

  it('przy jednej widocznej zakładce jej przełącznik jest wyłączony i wyjaśnia dlaczego', async () => {
    const hidden = [
      'moje-konto',
      'aktualnosci',
      'dokumenty',
      'nagrania',
      'dysk',
      'tlumacz',
      'msza',
      'asystent',
      'zapisane-offline',
      'kontakt',
      'plan',
      'modlitwy',
      'spiewnik',
      'mapa',
      'chat',
    ]
    localStorage.setItem(GUEST_KEY, JSON.stringify({ order: [], hidden }))
    session.isAuthenticated = false
    const wrapper = await mountSettings()
    expect(isDisabled(wrapper, 'zapis')).toBe(true)
    // Ukrytą zakładkę zawsze można pokazać.
    expect(isDisabled(wrapper, 'modlitwy')).toBe(false)
    expect(wrapper.text()).toContain(pl.settings.menuLastHint)
  })

  it('strzałka w dół przesuwa wiersz w obrębie sekcji', async () => {
    const wrapper = await mountSettings()
    await wrapper.get('[data-testid="reorder-down-zapis"]').trigger('click')
    await flushPromises()
    expect(groupIds(wrapper, 'general').slice(0, 3)).toEqual(['moje-konto', 'zapis', 'aktualnosci'])
    expect(groupIds(wrapper, 'pilgrimage')).toEqual(['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat'])
  })

  it('pierwsza pozycja sekcji ma wyłączoną strzałkę w górę', async () => {
    const wrapper = await mountSettings()
    expect(wrapper.get('[data-testid="reorder-up-zapis"]').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[data-testid="reorder-up-plan"]').attributes('aria-disabled')).toBe('true')
  })

  it('przycisk Przywróć domyślne menu wraca do kolejności i widoczności z rejestru', async () => {
    const wrapper = await mountSettings()
    await toggle(wrapper, 'dokumenty').trigger('click')
    await wrapper.get('[data-testid="reorder-down-zapis"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="settings-menu-reset"]').trigger('click')
    await flushPromises()
    expect(isChecked(wrapper, 'dokumenty')).toBe(true)
    expect(groupIds(wrapper, 'general').slice(0, 2)).toEqual(['zapis', 'moje-konto'])
  })
})

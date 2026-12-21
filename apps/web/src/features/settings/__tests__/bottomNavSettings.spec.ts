import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QBtn, QItem, QItemSection, QList, QToggle, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
import { usePinnedTabsStore } from '@/stores/pinnedTabs'
import BottomNavSettings from '../components/BottomNavSettings.vue'

const session = reactive({ isAuthenticated: true })
const feedback = reactive({ anonymousEnabled: false })

vi.mock('@/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => feedback }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const mountSettings = async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(BottomNavSettings, {
    global: {
      plugins: [Quasar, i18n, pinia],
      components: { QBtn, QItem, QItemSection, QList, QToggle },
    },
  })
  await flushPromises()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountSettings>>

/**
 * Przełącznik Quasar (role=switch). Wyłączony nie ma natywnego inputa,
 * więc stan czytamy z atrybutów ARIA, a nie z `disabled` na inpucie.
 */
const toggleEl = (wrapper: Wrapper, id: string) => wrapper.get(`[data-testid="settings-bottom-nav-${id}"]`)
const isDisabled = (wrapper: Wrapper, id: string): boolean =>
  toggleEl(wrapper, id).attributes('aria-disabled') === 'true'
const isChecked = (wrapper: Wrapper, id: string): boolean =>
  toggleEl(wrapper, id).attributes('aria-checked') === 'true'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  session.isAuthenticated = true
  feedback.anonymousEnabled = false
})

describe('BottomNavSettings - sekcja Dolny pasek', () => {
  it('pokazuje przełączniki tylko dla zakładek dostępnych dla zalogowanego', async () => {
    const wrapper = await mountSettings()
    expect(wrapper.find('[data-testid="settings-bottom-nav-plan"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="settings-bottom-nav-opinia-anonimowa"]').exists()).toBe(false)
  })

  it('dla gościa nie pokazuje zakładek wymagających logowania', async () => {
    session.isAuthenticated = false
    const wrapper = await mountSettings()
    expect(wrapper.find('[data-testid="settings-bottom-nav-plan"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="settings-bottom-nav-modlitwy"]').exists()).toBe(true)
  })

  it('stawia przypięte zakładki przed dostępnymi i pokazuje nagłówki grup', async () => {
    const wrapper = await mountSettings()
    const labels = wrapper.findAll('.q-item').map((row) => row.text().trim())

    expect(labels.slice(0, 5)).toEqual([
      pl.nav.plan,
      pl.nav.prayers,
      pl.nav.songbook,
      pl.nav.map,
      pl.nav.chat,
    ])
    expect(labels[5]).toBe(pl.nav.news)
    expect(wrapper.get('[data-testid="settings-bottom-nav-group-pinned"]').text()).toBe(
      pl.settings.bottomNavPinnedGroup,
    )
    expect(wrapper.get('[data-testid="settings-bottom-nav-group-available"]').text()).toBe(
      pl.settings.bottomNavAvailableGroup,
    )
  })

  it('utrzymuje 16 px dla hintu i licznika', async () => {
    const wrapper = await mountSettings()
    expect(wrapper.get('[data-testid="settings-bottom-nav-hint"]').classes()).toContain('text-body1')
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').classes()).toContain('text-body1')
  })

  it('pokazuje licznik przypiętych z limitem 7', async () => {
    const wrapper = await mountSettings()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 5 z 7')
  })

  it('przy siedmiu przypiętych wyłącza przełączniki nieprzypiętych i wyjaśnia dlaczego (ADR-0075)', async () => {
    localStorage.setItem(
      'ordynariat:pinned-tabs:v1',
      JSON.stringify(['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat', 'nagrania', 'kontakt']),
    )
    const wrapper = await mountSettings()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 7 z 7')
    expect(isDisabled(wrapper, 'msza')).toBe(true)
    expect(isDisabled(wrapper, 'plan')).toBe(false)
    expect(wrapper.text()).toContain('Pasek jest pełny')
  })

  it('przy jednej przypiętej zakładce wyłącza jej odpięcie i wyjaśnia minimum', async () => {
    localStorage.setItem('ordynariat:pinned-tabs:v1', JSON.stringify(['modlitwy']))
    const wrapper = await mountSettings()
    expect(isDisabled(wrapper, 'modlitwy')).toBe(true)
    expect(isDisabled(wrapper, 'kontakt')).toBe(false)
    expect(wrapper.text()).toContain('Musi zostać co najmniej jedna zakładka')
  })

  it('odpięcie przełącznikiem usuwa zakładkę z paska i odblokowuje przypięcie innej', async () => {
    const wrapper = await mountSettings()
    await toggleEl(wrapper, 'plan').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 4 z 7')
    expect(isChecked(wrapper, 'plan')).toBe(false)
    expect(isDisabled(wrapper, 'kontakt')).toBe(false)
  })

  it('przycisk Przywróć domyślne wraca do pięciu domyślnych zakładek', async () => {
    const wrapper = await mountSettings()
    await toggleEl(wrapper, 'plan').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="settings-bottom-nav-reset"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 5 z 7')
    expect(isChecked(wrapper, 'plan')).toBe(true)
  })

  it('przyciski w górę i w dół zmieniają kolejność paska od razu i zapisują ją', async () => {
    const wrapper = await mountSettings()
    await wrapper.get('[data-testid="settings-bottom-nav-down-plan"]').trigger('click')
    await flushPromises()
    expect(usePinnedTabsStore().barTabs.map((t) => t.id)).toEqual([
      'modlitwy',
      'plan',
      'spiewnik',
      'mapa',
      'chat',
    ])

    await wrapper.get('[data-testid="settings-bottom-nav-up-plan"]').trigger('click')
    await flushPromises()
    expect(usePinnedTabsStore().barTabs.map((t) => t.id)).toEqual([
      'plan',
      'modlitwy',
      'spiewnik',
      'mapa',
      'chat',
    ])
    expect(JSON.parse(localStorage.getItem('ordynariat:pinned-tabs:v1') ?? 'null')).toEqual([
      'plan',
      'modlitwy',
      'spiewnik',
      'mapa',
      'chat',
    ])
  })

  it('w górę jest wyłączone przy pierwszej przypiętej, w dół przy ostatniej', async () => {
    const wrapper = await mountSettings()
    const isBtnDisabled = (id: string): boolean =>
      wrapper.get(`[data-testid="${id}"]`).attributes('aria-disabled') === 'true'
    expect(isBtnDisabled('settings-bottom-nav-up-plan')).toBe(true)
    expect(isBtnDisabled('settings-bottom-nav-down-chat')).toBe(true)
    expect(isBtnDisabled('settings-bottom-nav-down-plan')).toBe(false)
  })

  it('przyciski przesuwania mają etykietę z nazwą zakładki dla czytnika ekranu', async () => {
    const wrapper = await mountSettings()
    expect(wrapper.get('[data-testid="settings-bottom-nav-down-plan"]').attributes('aria-label')).toContain(
      pl.nav.plan,
    )
  })

  it('uchwyt przeciągania jest poza tabulatorem i ukryty przed czytnikiem (klawiaturę obsługują przyciski w górę i w dół, ADR-0075)', async () => {
    const wrapper = await mountSettings()
    const handle = wrapper.get('[data-testid="settings-bottom-nav-handle-plan"]')
    expect(handle.attributes('tabindex')).toBe('-1')
    expect(handle.attributes('aria-hidden')).toBe('true')
  })
})

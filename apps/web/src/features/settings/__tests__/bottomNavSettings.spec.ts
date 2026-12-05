import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QBtn, QItem, QItemSection, QList, QToggle, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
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

  it('pokazuje licznik przypiętych z limitem', async () => {
    const wrapper = await mountSettings()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 5 z 5')
  })

  it('przy pełnym pasku wyłącza przełączniki nieprzypiętych i wyjaśnia dlaczego', async () => {
    const wrapper = await mountSettings()
    expect(isDisabled(wrapper, 'tlumacz')).toBe(true)
    expect(isDisabled(wrapper, 'plan')).toBe(false)
    expect(wrapper.text()).toContain('Pasek jest pełny')
  })

  it('przy jednej przypiętej zakładce wyłącza jej odpięcie i wyjaśnia minimum', async () => {
    localStorage.setItem('ordynariat:pinned-tabs:v1', JSON.stringify(['modlitwy']))
    const wrapper = await mountSettings()
    expect(isDisabled(wrapper, 'modlitwy')).toBe(true)
    expect(isDisabled(wrapper, 'tlumacz')).toBe(false)
    expect(wrapper.text()).toContain('Musi zostać co najmniej jedna zakładka')
  })

  it('odpięcie przełącznikiem usuwa zakładkę z paska i odblokowuje przypięcie innej', async () => {
    const wrapper = await mountSettings()
    await toggleEl(wrapper, 'plan').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 4 z 5')
    expect(isChecked(wrapper, 'plan')).toBe(false)
    expect(isDisabled(wrapper, 'tlumacz')).toBe(false)
  })

  it('przycisk Przywróć domyślne wraca do pięciu domyślnych zakładek', async () => {
    const wrapper = await mountSettings()
    await toggleEl(wrapper, 'plan').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="settings-bottom-nav-reset"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="settings-bottom-nav-count"]').text()).toBe('Na pasku: 5 z 5')
    expect(isChecked(wrapper, 'plan')).toBe(true)
  })
})

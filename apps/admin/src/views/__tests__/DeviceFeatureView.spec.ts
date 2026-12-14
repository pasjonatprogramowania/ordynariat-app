import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import DeviceFeatureView from '../DeviceFeatureView.vue'

const { handoffToWeb } = vi.hoisted(() => ({ handoffToWeb: vi.fn() }))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ handoffToWeb }),
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({ activeId: 'pil-9' }),
}))

const FEATURES = ['msza', 'tlumacz', 'asystent'] as const

async function mountView(feature: (typeof FEATURES)[number], mode: 'edit' | 'preview') {
  setActivePinia(createPinia())
  useAdminViewModeStore().setMode(mode)
  const wrapper = mount(DeviceFeatureView, {
    props: { feature },
    global: { plugins: [Quasar, i18n], components: { QBtn } },
  })
  await flushPromises()
  return wrapper
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  handoffToWeb.mockClear()
})

describe('DeviceFeatureView - funkcje aplikacji dostępne dla personelu (ADR-0090)', () => {
  it.each(FEATURES)('%s: pokazuje tytuł, opis i przycisk otwarcia w aplikacji', async (feature) => {
    const wrapper = await mountView(feature, 'edit')
    const root = wrapper.find(`[data-testid="admin-feature-${feature}"]`)
    expect(root.exists()).toBe(true)
    expect(root.text()).not.toContain(`features.${feature}`)
    expect(root.find('[data-testid="admin-feature-description"]').text().length).toBeGreaterThan(20)
    expect(root.find('[data-testid="admin-feature-open"]').exists()).toBe(true)
  })

  it.each(['edit', 'preview'] as const)('w trybie %s nie ma pól formularza ani zapisu', async (mode) => {
    const wrapper = await mountView('msza', mode)
    expect(wrapper.findAll('input, textarea, select').length).toBe(0)
    expect(wrapper.find('[data-testid="admin-feature-save"]').exists()).toBe(false)
  })

  it('przycisk otwarcia przekazuje sesję z kontekstem i otwiera trasę w aplikacji pielgrzyma', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { assign } as unknown as Location)

    const wrapper = await mountView('tlumacz', 'edit')
    await wrapper.get('[data-testid="admin-feature-open"]').trigger('click')

    expect(handoffToWeb).toHaveBeenCalledWith('pil-9')
    expect(assign).toHaveBeenCalledWith('/tlumacz')
  })
})

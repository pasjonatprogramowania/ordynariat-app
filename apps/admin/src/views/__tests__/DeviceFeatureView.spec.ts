import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import DeviceFeatureView from '../DeviceFeatureView.vue'

const FEATURES = ['msza', 'tlumacz', 'zapisane-offline', 'asystent'] as const

async function mountView(feature: (typeof FEATURES)[number], mode: 'edit' | 'preview') {
  setActivePinia(createPinia())
  useAdminViewModeStore().setMode(mode)
  const wrapper = mount(DeviceFeatureView, {
    props: { feature },
    global: { plugins: [Quasar, i18n] },
  })
  await flushPromises()
  return wrapper
}

describe('DeviceFeatureView - funkcje urządzenia pielgrzyma (podgląd)', () => {
  it.each(FEATURES)('%s: pokazuje własny tytuł i opis zamiast klucza tłumaczenia', async (feature) => {
    const wrapper = await mountView(feature, 'edit')
    const root = wrapper.find(`[data-testid="admin-feature-${feature}"]`)
    expect(root.exists()).toBe(true)
    expect(root.text()).not.toContain(`features.${feature}`)
    expect(root.find('[data-testid="admin-feature-description"]').text().length).toBeGreaterThan(20)
  })

  it.each(['edit', 'preview'] as const)('w trybie %s nie ma pól formularza ani zapisu', async (mode) => {
    const wrapper = await mountView('msza', mode)
    expect(wrapper.findAll('input, textarea, select').length).toBe(0)
    expect(wrapper.find('[data-testid="admin-feature-save"]').exists()).toBe(false)
  })

  it('wyjaśnia, że funkcja działa na telefonie pielgrzyma, nie w panelu', async () => {
    const wrapper = await mountView('tlumacz', 'preview')
    expect(wrapper.find('[data-testid="admin-feature-device-note"]').exists()).toBe(true)
  })
})

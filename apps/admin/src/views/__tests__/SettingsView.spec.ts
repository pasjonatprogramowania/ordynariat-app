import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QIcon, QSelect, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { ADMIN_PREFS_KEY } from '@/utils/uiPrefs'
import SettingsView from '../SettingsView.vue'

function mountSettings() {
  return mount(SettingsView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QIcon, QSelect },
    },
  })
}

describe('SettingsView', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.style.fontSize = ''
    document.documentElement.style.backgroundColor = ''
    delete document.documentElement.dataset.theme
    vi.unstubAllEnvs()
  })

  it('pokazuje wersję panelu z builda (odpowiednik karty wersji u pielgrzyma)', async () => {
    vi.stubEnv('VITE_APP_VERSION', '9.9.9')
    const wrapper = mountSettings()
    await flushPromises()

    const card = wrapper.get('[data-testid="settings-version"]')
    expect(card.text()).toContain('Wersja panelu')
    expect(card.text()).toContain('9.9.9')
  })

  it('pokazuje 0.0.0 gdy build nie podał wersji', async () => {
    const wrapper = mountSettings()
    await flushPromises()

    expect(wrapper.get('[data-testid="settings-version"]').text()).toContain('0.0.0')
  })

  it('przełącznik motywu zmienia etykietę i zapisuje preferencje', async () => {
    const wrapper = mountSettings()
    await flushPromises()
    const before = wrapper.text().includes('ciemny')

    await wrapper.get('button').trigger('click')
    await flushPromises()

    const after = wrapper.text().includes('ciemny')
    expect(after).toBe(!before)
    expect(JSON.parse(localStorage.getItem(ADMIN_PREFS_KEY) ?? '{}').dark).toBe(after)
  })

  it('zmiana rozmiaru tekstu zapisuje preferencje i skaluje dokument', async () => {
    const wrapper = mountSettings()
    await flushPromises()

    wrapper.getComponent(QSelect).vm.$emit('update:model-value', 120)
    await flushPromises()

    expect(document.documentElement.style.fontSize).toBe('120%')
    expect(JSON.parse(localStorage.getItem(ADMIN_PREFS_KEY) ?? '{}').fontScale).toBe(120)
  })

  it('negatywny: uszkodzony localStorage nie wysypuje strony', async () => {
    localStorage.setItem(ADMIN_PREFS_KEY, 'nie-json{')
    const wrapper = mountSettings()
    await flushPromises()

    expect(wrapper.text()).toContain('Motyw')
    expect(wrapper.find('[data-testid="settings-version"]').exists()).toBe(true)
  })
})

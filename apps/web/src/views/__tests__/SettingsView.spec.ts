/** Ustawienia - suwak wysokości mapy w procentach (#366). */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QSelect, QSlider, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useSessionStore } from '@/stores/session'
import { useUiStore } from '@/stores/ui'
import SettingsView from '../SettingsView.vue'

vi.mock('@/pwa/push', () => ({ isPushSupported: () => false }))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: null }),
}))

async function mountSettings() {
  const wrapper = mount(SettingsView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QSelect, QSlider },
    },
  })
  await flushPromises()
  return wrapper
}

describe('SettingsView - wysokość mapy (#366)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('suwak zaczyna od zapisanej wartości i ma zakres 30-90%', async () => {
    useUiStore().setMapHeight(40)
    const wrapper = await mountSettings()

    const slider = wrapper.findComponent(QSlider)
    expect(slider.props('modelValue')).toBe(40)
    expect(slider.props('min')).toBe(30)
    expect(slider.props('max')).toBe(90)
    wrapper.unmount()
  })

  it('przesunięcie suwaka zapisuje wysokość w store', async () => {
    const wrapper = await mountSettings()

    wrapper.findComponent(QSlider).vm.$emit('update:modelValue', 45)
    await wrapper.vm.$nextTick()

    expect(useUiStore().mapHeight).toBe(45)
    wrapper.unmount()
  })

  it('suwak bez wartości (null) nie zmienia zapisanej wysokości', async () => {
    useUiStore().setMapHeight(40)
    const wrapper = await mountSettings()

    wrapper.findComponent(QSlider).vm.$emit('update:modelValue', null)
    await wrapper.vm.$nextTick()

    expect(useUiStore().mapHeight).toBe(40)
    wrapper.unmount()
  })

  it('"Przywróć 50%" ustawia 50%', async () => {
    useUiStore().setMapHeight(85)
    const wrapper = await mountSettings()

    await wrapper.find('[data-testid="map-height-reset"]').trigger('click')

    expect(useUiStore().mapHeight).toBe(50)
    wrapper.unmount()
  })

  it('reset jest nieaktywny, gdy wartość jest domyślna', async () => {
    const wrapper = await mountSettings()

    expect(wrapper.find('[data-testid="map-height-reset"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('sekcje Ustawień mają strukturę nagłówków h2', async () => {
    const wrapper = await mountSettings()

    const titles = wrapper.findAll('h2').map((title) => title.text())
    expect(titles).toEqual(['Motyw', 'Rozmiar tekstu', 'Wysokość mapy'])
    wrapper.unmount()
  })

  it('przycisk wylogowania ze wszystkich urządzeń po potwierdzeniu wywołuje logoutAllDevices', async () => {
    localStorage.setItem('ordynariat:web:token', 'tok-test')
    const wrapper = await mountSettings()
    const session = useSessionStore()
    const spy = vi.spyOn(session, 'logoutAllDevices').mockResolvedValue({ ok: true, data: { ok: true } })

    await wrapper.find('[data-testid="settings-logout-all"]').trigger('click')
    await flushPromises()
    const confirmBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="settings-logout-all-confirm"]',
    )
    expect(confirmBtn).not.toBeNull()
    confirmBtn?.click()
    await flushPromises()

    expect(spy).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})

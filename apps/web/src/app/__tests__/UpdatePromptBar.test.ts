import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import UpdatePromptBar from '../components/UpdatePromptBar.vue'
import i18n from '@/i18n'

const mountBar = (visible: boolean) =>
  mount(UpdatePromptBar, {
    props: { visible },
    global: { plugins: [Quasar, i18n] },
  })

describe('UpdatePromptBar', () => {
  it('nie renderuje się, gdy nie ma nowej wersji', () => {
    const wrapper = mountBar(false)

    expect(wrapper.find('[data-testid="update-prompt"]').exists()).toBe(false)
  })

  it('jest ogłaszany przez czytnik ekranu i ma oba przyciski', () => {
    const wrapper = mountBar(true)

    const prompt = wrapper.find('[data-testid="update-prompt"]')
    expect(prompt.exists()).toBe(true)
    expect(prompt.attributes('role')).toBe('status')
    expect(prompt.attributes('aria-live')).toBe('polite')
    expect(wrapper.find('[data-testid="update-refresh"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="update-later"]').exists()).toBe(true)
  })

  it('emituje update po kliknięciu „Odśwież”', async () => {
    const wrapper = mountBar(true)

    await wrapper.find('[data-testid="update-refresh"]').trigger('click')

    expect(wrapper.emitted('update')).toHaveLength(1)
  })

  it('emituje later po kliknięciu „Później”', async () => {
    const wrapper = mountBar(true)

    await wrapper.find('[data-testid="update-later"]').trigger('click')

    expect(wrapper.emitted('later')).toHaveLength(1)
  })
})

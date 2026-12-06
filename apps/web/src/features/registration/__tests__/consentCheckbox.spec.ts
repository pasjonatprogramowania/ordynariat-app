import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { QCheckbox, Quasar } from 'quasar'
import ConsentCheckbox from '../components/ConsentCheckbox.vue'

const mountCheckbox = (modelValue = false) =>
  mount(ConsentCheckbox, {
    props: {
      modelValue,
      label: 'Zgoda testowa',
      policyUrl: 'https://example.com/klauzula',
      testid: 'consent-processing',
    },
    global: { plugins: [Quasar], components: { QCheckbox } },
  })

describe('ConsentCheckbox (R-02)', () => {
  it('renderuje się niezaznaczony przy pierwszym renderze', () => {
    const wrapper = mountCheckbox(false)
    const input = wrapper.find('input[type="checkbox"]')
    expect(input.exists()).toBe(true)
    expect((input.element as HTMLInputElement).checked).toBe(false)
  })

  it('kliknięcie emituje update:modelValue=true', async () => {
    const wrapper = mountCheckbox(false)
    await wrapper.find('.q-checkbox').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([true])
  })

  it('link do klauzuli otwiera się bezpiecznie w nowej karcie', () => {
    const wrapper = mountCheckbox(false)
    const link = wrapper.find('[data-testid="consent-policy-link"]')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
  })

  it('bez v-model przełącza stan lokalnie (tryb niekontrolowany)', async () => {
    const wrapper = mount(ConsentCheckbox, {
      props: { label: 'Zgoda testowa', testid: 'consent-processing' },
      global: { plugins: [Quasar], components: { QCheckbox } },
    })
    await wrapper.find('.q-checkbox').trigger('click')
    // Natywny <input> dostaje `checked` tylko przy `name`; stan czytamy z aria-checked.
    expect(wrapper.find('.q-checkbox').attributes('aria-checked')).toBe('true')
  })

  it('z v-model stan wynika wyłącznie z rodzica (tryb kontrolowany)', async () => {
    const onUpdate = vi.fn()
    const wrapper = mount(ConsentCheckbox, {
      props: { modelValue: false, label: 'Zgoda testowa' },
      attrs: { 'onUpdate:modelValue': onUpdate },
      global: { plugins: [Quasar], components: { QCheckbox } },
    })
    await wrapper.find('.q-checkbox').trigger('click')
    expect(onUpdate).toHaveBeenCalledWith(true)
    expect(wrapper.find('.q-checkbox').attributes('aria-checked')).toBe('false')
  })
})

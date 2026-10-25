import { describe, expect, it } from 'vitest'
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
})

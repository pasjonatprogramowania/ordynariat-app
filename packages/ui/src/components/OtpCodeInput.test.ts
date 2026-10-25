import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import OtpCodeInput from './OtpCodeInput.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: { pl: { auth: { codeLabel: 'Kod z e-maila' } } },
})

const mountInput = () =>
  mount(OtpCodeInput, {
    props: { modelValue: '' },
    global: { plugins: [Quasar, i18n] },
  })

describe('OtpCodeInput', () => {
  it('ogranicza pole do sześciu cyfr i używa autocomplete dla OTP', () => {
    const wrapper = mountInput()
    const input = wrapper.find('input')

    expect(input.attributes('maxlength')).toBe('6')
    expect(input.attributes('inputmode')).toBe('numeric')
    expect(input.attributes('autocomplete')).toBe('one-time-code')
  })

  it('aktualizuje model i emituje submit po Enter', async () => {
    const wrapper = mountInput()
    const input = wrapper.find('input')

    await input.setValue('123456')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['123456'])

    await input.trigger('keyup.enter')
    expect(wrapper.emitted('submit')).toHaveLength(1)
  })
})

/** UserPilgrimageDialog: anulowanie zamyka dialog emisją update:modelValue. */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QSelect, Quasar } from 'quasar'
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import UserPilgrimageDialog from '../UserPilgrimageDialog.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('UserPilgrimageDialog', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = mount(UserPilgrimageDialog, {
      attachTo: document.body,
      props: { modelValue: true, user: null, pilgrimages: [], canClear: true },
      global: {
        plugins: [Quasar, i18n],
        components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QSelect },
      },
    })
    await flushPromises()

    const cancel = wrapper
      .findAllComponents(QBtn)
      .find((button) => String(button.props('label') ?? '') === 'Anuluj')
    if (!cancel) throw new Error('brak przycisku Anuluj')
    await cancel.trigger('click')
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})

/** DeleteParticipantDialog: anulowanie zamyka dialog emisją update:modelValue. */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QCheckbox, QDialog, QInput, Quasar } from 'quasar'
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import DeleteParticipantDialog from '../DeleteParticipantDialog.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DeleteParticipantDialog', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = mount(DeleteParticipantDialog, {
      attachTo: document.body,
      props: { modelValue: true, participantId: 'u1', lastName: 'Testowy' },
      global: {
        plugins: [Quasar, i18n],
        components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QCheckbox, QDialog, QInput },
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

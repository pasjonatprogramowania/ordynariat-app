/** ExportDialog: anulowanie zamyka dialog emisją update:modelValue. */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QInput,
  QOptionGroup,
  Quasar,
  QToggle,
} from 'quasar'
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import ExportDialog from '../ExportDialog.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ExportDialog', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = mount(ExportDialog, {
      attachTo: document.body,
      props: {
        modelValue: true,
        pilgrimageId: 'p1',
        pilgrimageSlug: 'pielgrzymka',
        selectedIds: [],
        filter: '',
        total: 0,
      },
      global: {
        plugins: [Quasar, i18n],
        components: {
          QBanner,
          QBtn,
          QCard,
          QCardActions,
          QCardSection,
          QDialog,
          QInput,
          QOptionGroup,
          QToggle,
        },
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

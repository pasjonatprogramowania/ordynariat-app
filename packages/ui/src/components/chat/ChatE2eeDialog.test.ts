import { flushPromises, mount } from '@vue/test-utils'
import { QDialog, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import ChatE2eeDialog from './ChatE2eeDialog.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const mountDialog = (props: { recoveryCode: string | null; needsRecovery: boolean }) =>
  mount(ChatE2eeDialog, {
    props,
    global: { plugins: [Quasar, i18n], stubs: { teleport: true } },
    attachTo: document.body,
  })

describe('ChatE2eeDialog', () => {
  it('pozwala odłożyć odblokowanie, żeby nie blokować pokoju', async () => {
    const wrapper = mountDialog({ recoveryCode: null, needsRecovery: true })
    await flushPromises()

    await wrapper.get('[data-testid="e2ee-later"]').trigger('click')
    await flushPromises()

    expect(wrapper.findComponent(QDialog).props('modelValue')).toBe(false)
    wrapper.unmount()
  })
})

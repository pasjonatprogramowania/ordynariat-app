import { flushPromises, mount } from '@vue/test-utils'
import { QCheckbox, QDialog, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import ChatE2eeDialog from './ChatE2eeDialog.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const mountDialog = (props: { recoveryCode: string | null; request?: 'recover' | 'reset' | null }) =>
  mount(ChatE2eeDialog, {
    props,
    global: { plugins: [Quasar, i18n], stubs: { teleport: true } },
    attachTo: document.body,
  })

const isOpen = (wrapper: ReturnType<typeof mountDialog>) => wrapper.findComponent(QDialog).props('modelValue')

describe('ChatE2eeDialog', () => {
  it('stan needs_recovery bez żądania użytkownika nie otwiera dialogu', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: null })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(false)
    expect(wrapper.find('[data-testid="e2ee-code-input"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('po żądaniu „Przywróć kodem" pokazuje pole na kod', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-code-input"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('pozwala odłożyć odblokowanie, żeby nie blokować pokoju', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()

    await wrapper.get('[data-testid="e2ee-later"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(isOpen(wrapper)).toBe(false)
    wrapper.unmount()
  })

  it('żądanie resetu pokazuje potwierdzenie „Zacząć od nowa?"', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'reset' })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-reset"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('nowy kod odzyskiwania ma pierwszeństwo i znika po potwierdzeniu zapisania', async () => {
    const wrapper = mountDialog({ recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD', request: null })
    await flushPromises()

    expect(wrapper.get('[data-testid="e2ee-recovery-code"]').text()).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
    expect(wrapper.get('[data-testid="e2ee-ack"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="e2ee-ack"]').trigger('click')
    expect(wrapper.emitted('ack')).toBeUndefined()

    await wrapper.findComponent(QCheckbox).setValue(true)
    expect(wrapper.get('[data-testid="e2ee-ack"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="e2ee-ack"]').trigger('click')
    expect(wrapper.emitted('ack')).toHaveLength(1)
    wrapper.unmount()
  })

  it('zmiana kodu odzyskiwania resetuje potwierdzenie zapisania', async () => {
    const wrapper = mountDialog({ recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD', request: null })
    await flushPromises()
    await wrapper.findComponent(QCheckbox).setValue(true)
    expect(wrapper.get('[data-testid="e2ee-ack"]').attributes('disabled')).toBeUndefined()

    await wrapper.setProps({ recoveryCode: 'EEEEE-FFFFF-GGGGG-HHHHH' })
    await flushPromises()

    expect(wrapper.get('[data-testid="e2ee-ack"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="e2ee-ack"]').trigger('click')
    expect(wrapper.emitted('ack')).toBeUndefined()
    wrapper.unmount()
  })

  it('dialog nie zamyka się przypadkiem (persistent)', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()

    expect(wrapper.findComponent(QDialog).props('persistent')).toBe(true)
    wrapper.unmount()
  })

  it('potwierdzenie resetu emituje reset, a „Wróć" nic nie emituje', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'reset' })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-reset"]').trigger('click')
    expect(wrapper.emitted('reset')).toHaveLength(1)
    wrapper.unmount()

    const cancelled = mountDialog({ recoveryCode: null, request: 'reset' })
    await flushPromises()
    const back = cancelled.findAll('button').find((b) => b.text() === 'Wróć')
    expect(back).toBeTruthy()
    await back!.trigger('click')
    expect(cancelled.emitted('reset')).toBeUndefined()
    cancelled.unmount()
  })
})

import { flushPromises, mount } from '@vue/test-utils'
import { QCheckbox, QDialog, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import ChatE2eeDialog from './ChatE2eeDialog.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const mountDialog = (props: {
  recoveryCode: string | null
  request?: 'recover' | 'reset' | null
  error?: string
  canPasskey?: boolean
  canQrUnlock?: boolean
  canFreshOtp?: boolean
}) =>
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

  it('po udanym resecie bez kodu (zapieczętowana kopia) dialog znika, gdy żądanie jest wyczyszczone', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-reset"]').trigger('click')
    expect(wrapper.emitted('reset')).toHaveLength(1)

    await wrapper.setProps({ request: null })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(false)
    wrapper.unmount()
  })

  it('nieudany reset zostawia dialog otwarty z komunikatem błędu', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-reset"]').trigger('click')

    await wrapper.setProps({ error: 'Nie udało się utworzyć nowych kluczy. Spróbuj ponownie.' })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(true)
    expect(wrapper.get('[data-testid="e2ee-reset-error"]').text()).toContain(
      'Nie udało się utworzyć nowych kluczy',
    )
    wrapper.unmount()
  })

  it('błąd złego kodu nie pokazuje się na potwierdzeniu resetu przed próbą resetu', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.setProps({ error: 'Niepoprawny kod odzyskiwania.' })
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')

    expect(wrapper.find('[data-testid="e2ee-reset"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-reset-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('błąd po nieudanym resecie jest widoczny z rolą alert', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-reset"]').trigger('click')
    await wrapper.setProps({ error: 'Nie udało się utworzyć nowych kluczy. Spróbuj ponownie.' })
    await flushPromises()

    const alert = wrapper.get('[data-testid="e2ee-reset-error"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.text()).toContain('Nie udało się utworzyć nowych kluczy')
    wrapper.unmount()
  })

  it('„Wróć" i ponowne wejście w reset ukrywa stary błąd', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-reset"]').trigger('click')
    await wrapper.setProps({ error: 'Nie udało się utworzyć nowych kluczy. Spróbuj ponownie.' })
    await flushPromises()
    expect(wrapper.find('[data-testid="e2ee-reset-error"]').exists()).toBe(true)

    const back = wrapper.findAll('button').find((b) => b.text() === 'Wróć')
    expect(back).toBeTruthy()
    await back!.trigger('click')
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')

    expect(wrapper.find('[data-testid="e2ee-reset-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('po zamknięciu i ponownym otwarciu z żądaniem resetu stary błąd jest ukryty', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.setProps({ error: 'Niepoprawny kod odzyskiwania.' })
    await wrapper.get('[data-testid="e2ee-later"]').trigger('click')
    await wrapper.setProps({ request: 'reset' })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-reset"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-reset-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('kod odzyskiwania pokazuje się, gdy żądanie znika jednocześnie z kodem', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-no-code"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-reset"]').trigger('click')

    await wrapper.setProps({ request: null, recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD' })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(true)
    expect(wrapper.get('[data-testid="e2ee-recovery-code"]').text()).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
    wrapper.unmount()
  })

  it('reset otwarty z menu pokoju zamyka się, gdy żądanie znika', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'reset' })
    await flushPromises()
    expect(isOpen(wrapper)).toBe(true)

    await wrapper.setProps({ request: null })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(false)
    wrapper.unmount()
  })

  it('bez prostszych opcji pole kodu jest widoczne od razu (kompatybilnie wstecz)', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover' })
    await flushPromises()

    expect(wrapper.find('[data-testid="e2ee-code-expansion"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="e2ee-passkey-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="e2ee-code-input"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('z prostszymi opcjami: kolejność Passkey → QR → OTP, a kod awaryjny zwinięty', async () => {
    const wrapper = mountDialog({
      recoveryCode: null,
      request: 'recover',
      canPasskey: true,
      canQrUnlock: true,
      canFreshOtp: true,
    })
    await flushPromises()

    const simple = wrapper
      .findAll(
        '[data-testid="e2ee-passkey-btn"], [data-testid="e2ee-qr-unlock-btn"], [data-testid="e2ee-fresh-otp-btn"]',
      )
      .map((w) => w.attributes('data-testid'))
    expect(simple).toEqual(['e2ee-passkey-btn', 'e2ee-qr-unlock-btn', 'e2ee-fresh-otp-btn'])
    for (const id of simple) {
      expect(wrapper.get(`[data-testid="${id}"]`).attributes('style')).toContain('44px')
    }

    const expansion = wrapper.get('[data-testid="e2ee-code-expansion"]')
    expect(expansion.text()).toContain('ostateczność')
    expect(expansion.find('[data-testid="e2ee-code-input"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('proste opcje emitują swoje zdarzenia', async () => {
    const wrapper = mountDialog({
      recoveryCode: null,
      request: 'recover',
      canPasskey: true,
      canQrUnlock: true,
      canFreshOtp: true,
    })
    await flushPromises()
    await wrapper.get('[data-testid="e2ee-passkey-btn"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-qr-unlock-btn"]').trigger('click')
    await wrapper.get('[data-testid="e2ee-fresh-otp-btn"]').trigger('click')

    expect(wrapper.emitted('recover-passkey')).toHaveLength(1)
    expect(wrapper.emitted('open-qr-unlock')).toHaveLength(1)
    expect(wrapper.emitted('request-fresh-otp')).toHaveLength(1)
    wrapper.unmount()
  })

  it('jedna prosta opcja wystarcza, by schować kod awaryjny do rozwinięcia', async () => {
    const wrapper = mountDialog({ recoveryCode: null, request: 'recover', canQrUnlock: true })
    await flushPromises()

    expect(wrapper.find('[data-testid="e2ee-code-expansion"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-passkey-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="e2ee-fresh-otp-btn"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

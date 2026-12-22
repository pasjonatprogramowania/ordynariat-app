import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it, vi } from 'vitest'
import ChatSecurityCard from './ChatSecurityCard.vue'

const mountCard = (props: Record<string, unknown> = {}) =>
  mount(ChatSecurityCard, {
    props: { autoRecoveryEnabled: true, hasPasskey: false, ...props },
    global: { plugins: [Quasar], stubs: { teleport: true } },
    attachTo: document.body,
  })

describe('ChatSecurityCard', () => {
  it('pokazuje czytelny status automatycznego odzysku', async () => {
    const enabled = mountCard({ autoRecoveryEnabled: true })
    await flushPromises()
    expect(enabled.get('[data-testid="chat-security-auto-recovery-status"]').text()).toBe('Włączony')
    expect(enabled.get('[data-testid="chat-security-auto-recovery"]').text()).toContain(
      'Automatyczny odzysk po logowaniu e-mailem',
    )
    enabled.unmount()

    const disabled = mountCard({ autoRecoveryEnabled: false })
    await flushPromises()
    expect(disabled.get('[data-testid="chat-security-auto-recovery-status"]').text()).toBe('Wyłączony')
    disabled.unmount()
  })

  it('wiersz passkey tylko gdy obsługiwany; „Włącz" emituje setup-passkey', async () => {
    const hidden = mountCard({ passkeySupported: false })
    await flushPromises()
    expect(hidden.find('[data-testid="chat-security-passkey"]').exists()).toBe(false)
    hidden.unmount()

    const supported = mountCard({ passkeySupported: true, hasPasskey: false })
    await flushPromises()
    expect(supported.get('[data-testid="chat-security-passkey-status"]').text()).toBe('Wyłączone')
    await supported.get('[data-testid="chat-security-passkey-enable"]').trigger('click')
    expect(supported.emitted('setup-passkey')).toHaveLength(1)
    supported.unmount()

    const configured = mountCard({ passkeySupported: true, hasPasskey: true })
    await flushPromises()
    expect(configured.get('[data-testid="chat-security-passkey-status"]').text()).toBe('Skonfigurowane')
    expect(configured.find('[data-testid="chat-security-passkey-enable"]').exists()).toBe(false)
    configured.unmount()
  })

  it('wskazówkę o ekranie głównym pokazuje tylko przy nietrwałym magazynie', async () => {
    const notPersistent = mountCard({ storagePersistent: false })
    await flushPromises()
    expect(notPersistent.get('[data-testid="chat-security-storage-hint"]').text()).toContain(
      'Dodaj aplikację do ekranu głównego',
    )
    notPersistent.unmount()

    for (const value of [true, null]) {
      const wrapper = mountCard({ storagePersistent: value })
      await flushPromises()
      expect(wrapper.find('[data-testid="chat-security-storage-hint"]').exists()).toBe(false)
      wrapper.unmount()
    }
  })

  it('przycisk QR emituje open-qr-scanner i ma 44 px wysokości', async () => {
    const wrapper = mountCard()
    await flushPromises()
    const qr = wrapper.get('[data-testid="chat-security-qr-btn"]')
    expect(qr.classes()).toContain('chat-security-touch')
    await qr.trigger('click')
    expect(wrapper.emitted('open-qr-scanner')).toHaveLength(1)
    wrapper.unmount()
  })

  it('podgląd kodu awaryjnego pobiera kod i pokazuje akcje kopiuj/pobierz/drukuj', async () => {
    const loadEmergencyCode = vi.fn(async () => 'AAAAA-BBBBB-CCCCC-DDDDD')
    const wrapper = mountCard({ loadEmergencyCode })
    await flushPromises()
    await wrapper.get('[data-testid="chat-security-code-btn"]').trigger('click')
    await flushPromises()

    expect(loadEmergencyCode).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="chat-security-code"]').text()).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
    expect(wrapper.find('[data-testid="chat-security-code-copy"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-security-code-download"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-security-code-print"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('bez źródła kodu nie kłamie: pokazuje wyjaśnienie zamiast kodu', async () => {
    const wrapper = mountCard()
    await flushPromises()
    await wrapper.get('[data-testid="chat-security-code-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="chat-security-code"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chat-security-code-empty"]').text()).toContain(
      'nie jest teraz dostępny',
    )
    wrapper.unmount()
  })

  it('tryb ścisły: ostrzeżenie i potwierdzenie przed wyłączeniem automatycznego odzysku', async () => {
    const wrapper = mountCard({ autoRecoveryEnabled: true })
    await flushPromises()
    await wrapper.get('[data-testid="chat-security-disable-auto"]').trigger('click')
    await flushPromises()

    const dialog = wrapper.get('[data-testid="chat-security-disable-dialog"]')
    expect(dialog.text()).toContain('nieodwracalnie stracisz dostęp')
    expect(wrapper.emitted('disable-auto-recovery')).toBeUndefined()

    await wrapper.get('[data-testid="chat-security-disable-confirm"]').trigger('click')
    expect(wrapper.emitted('disable-auto-recovery')).toHaveLength(1)
    wrapper.unmount()
  })
})

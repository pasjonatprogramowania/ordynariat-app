import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatQrScannerDialog from './ChatQrScannerDialog.vue'

describe('ChatQrScannerDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('bez BarcodeDetector (Cordova / Firefox) nadal prosi o kamerę gdy dostępna i oferuje zdjęcie kodu', async () => {
    const stop = vi.fn()
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    const wrapper = mount(ChatQrScannerDialog, {
      props: { modelValue: true },
      global: { plugins: [Quasar] },
      attachTo: document.body,
    })
    await flushPromises()

    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } })
    expect(document.body.querySelector('[data-testid="qr-photo-btn"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('prop hint zastępuje podpowiedź o obecności (skaner parowania mszy, ADR-0114)', async () => {
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] })
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    // jsdom nie przyjmuje MediaStream w srcObject ani nie odtwarza wideo.
    const srcObject = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject')
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, set: () => {} })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)

    const wrapper = mount(ChatQrScannerDialog, {
      props: { modelValue: true, hint: 'Skieruj kamerę na kod z aplikacji nadawcy.' },
      global: { plugins: [Quasar] },
      attachTo: document.body,
    })
    await flushPromises()

    expect(document.body.textContent).toContain('Skieruj kamerę na kod z aplikacji nadawcy.')
    expect(document.body.textContent).not.toContain('potwierdzić obecność')
    wrapper.unmount()
    if (srcObject) Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', srcObject)
  })
})

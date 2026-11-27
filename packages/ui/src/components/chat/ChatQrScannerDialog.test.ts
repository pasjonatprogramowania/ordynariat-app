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
})

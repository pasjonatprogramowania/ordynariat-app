import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { beforeEach, describe, expect, it } from 'vitest'
import ChatQrScannerDialog from './ChatQrScannerDialog.vue'

describe('ChatQrScannerDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('bez BarcodeDetector (Cordova) oferuje zdjęcie kodu', async () => {
    const wrapper = mount(ChatQrScannerDialog, {
      props: { modelValue: true },
      global: { plugins: [Quasar] },
      attachTo: document.body,
    })
    await flushPromises()

    expect(document.body.querySelector('[data-testid="qr-photo-btn"]')).not.toBeNull()
    expect(document.body.textContent).toContain('Zrób zdjęcie kodu')
    wrapper.unmount()
  })
})

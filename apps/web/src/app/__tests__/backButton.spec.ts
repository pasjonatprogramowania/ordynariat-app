/**
 * Testy sprzętowego Back (A-10): kolejność decyzji i rejestracja tylko w Cordovie.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QDialog, Quasar } from 'quasar'
import { defineComponent, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  closeTopQuasarOverlay,
  handleBackButton,
  installCordovaBackButton,
  type BackNavigation,
} from '../backButton'

const makeNavigation = (overrides: Partial<BackNavigation> = {}): BackNavigation => ({
  closeTopOverlay: vi.fn(() => false),
  canGoBack: vi.fn(() => false),
  goBack: vi.fn(),
  exitApp: vi.fn(),
  ...overrides,
})

const setCordova = (value: unknown): void => {
  ;(window as unknown as Record<string, unknown>).cordova = value
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).cordova
  document.body.innerHTML = ''
})

describe('handleBackButton', () => {
  it('najpierw zamyka dialog/menu i nie zmienia trasy', () => {
    const navigation = makeNavigation({ closeTopOverlay: vi.fn(() => true), canGoBack: vi.fn(() => true) })

    handleBackButton(navigation)

    expect(navigation.closeTopOverlay).toHaveBeenCalledTimes(1)
    expect(navigation.goBack).not.toHaveBeenCalled()
    expect(navigation.exitApp).not.toHaveBeenCalled()
  })

  it('bez overlaya wraca do poprzedniego ekranu', () => {
    const navigation = makeNavigation({ canGoBack: vi.fn(() => true) })

    handleBackButton(navigation)

    expect(navigation.goBack).toHaveBeenCalledTimes(1)
    expect(navigation.exitApp).not.toHaveBeenCalled()
  })

  it('na rootcie (brak historii) zamyka aplikację', () => {
    const navigation = makeNavigation()

    handleBackButton(navigation)

    expect(navigation.goBack).not.toHaveBeenCalled()
    expect(navigation.exitApp).toHaveBeenCalledTimes(1)
  })
})

describe('closeTopQuasarOverlay', () => {
  it('bez dialogu/menu nic nie robi', () => {
    expect(closeTopQuasarOverlay()).toBe(false)
  })

  it('z otwartym dialogiem wysyła Escape z keyCode 27', () => {
    document.body.innerHTML = '<div class="q-dialog"></div>'
    const onKeyup = vi.fn()
    window.addEventListener('keyup', onKeyup)

    expect(closeTopQuasarOverlay()).toBe(true)

    expect(onKeyup).toHaveBeenCalledTimes(1)
    const event = onKeyup.mock.calls[0]?.[0] as KeyboardEvent | undefined
    expect(event?.keyCode).toBe(27)
    window.removeEventListener('keyup', onKeyup)
  })

  it('zamyka prawdziwy QDialog (stos Escape Quasara)', async () => {
    const open = ref(true)
    const wrapper = mount(
      defineComponent({
        components: { QDialog },
        setup: () => ({ open }),
        template: '<q-dialog v-model="open"><q-card>test</q-card></q-dialog>',
      }),
      { global: { plugins: [Quasar] }, attachTo: document.body },
    )
    await flushPromises()
    expect(document.querySelector('.q-dialog')).not.toBeNull()

    expect(closeTopQuasarOverlay()).toBe(true)
    await flushPromises()

    expect(open.value).toBe(false)
    wrapper.unmount()
  })
})

describe('installCordovaBackButton', () => {
  it('w przeglądarce nie rejestruje żadnego listenera', () => {
    const add = vi.spyOn(document, 'addEventListener')
    const dispose = installCordovaBackButton(makeNavigation())

    expect(add).not.toHaveBeenCalled()
    dispose()
    add.mockRestore()
  })

  it('rejestruje backbutton dopiero po deviceready', () => {
    setCordova({})
    const navigation = makeNavigation()
    const add = vi.spyOn(document, 'addEventListener')
    const dispose = installCordovaBackButton(navigation)

    expect(add.mock.calls.some(([name]) => name === 'backbutton')).toBe(false)
    document.dispatchEvent(new Event('deviceready'))
    expect(add.mock.calls.some(([name]) => name === 'backbutton')).toBe(true)

    document.dispatchEvent(new Event('backbutton'))
    expect(navigation.exitApp).toHaveBeenCalledTimes(1)

    dispose()
    add.mockRestore()
  })
})

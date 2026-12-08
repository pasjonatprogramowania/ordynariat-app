/**
 * Widok „Zainstaluj aplikację” (issue #423): auto-detekcja przeglądarki,
 * przełącznik instrukcji, natywne CTA i komunikat po instalacji.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QBtnToggle, QCard, QCardSection, QIcon, Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import pl from '@/locales/pl.json'
import InstallView from '../InstallView.vue'

const controls = vi.hoisted(() => ({
  canInstall: false,
  installed: false,
  promptInstall: vi.fn(async () => 'accepted' as const),
}))

vi.mock('@/pwa/install', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/pwa/install')>()
  const { computed } = await import('vue')
  return {
    ...actual,
    usePwaInstall: () => ({
      canInstall: computed(() => controls.canInstall),
      installed: computed(() => controls.installed),
      promptInstall: controls.promptInstall,
      dispose: () => undefined,
    }),
  }
})

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const setUserAgent = (userAgent: string): void => {
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, get: () => userAgent })
}

const mountView = async () => {
  const wrapper = mount(InstallView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QBtnToggle, QCard, QCardSection, QIcon },
    },
  })
  await flushPromises()
  return wrapper
}

const selectBrowser = async (
  wrapper: Awaited<ReturnType<typeof mountView>>,
  label: string,
): Promise<void> => {
  const button = wrapper
    .get('[data-testid="install-browsers"]')
    .findAll('button')
    .find((item) => item.text().trim() === label)
  expect(button).toBeDefined()
  await button?.trigger('click')
  await flushPromises()
}

describe('InstallView', () => {
  beforeEach(() => {
    controls.canInstall = false
    controls.installed = false
    controls.promptInstall.mockClear()
    setUserAgent(CHROME_UA)
  })

  afterEach(() => {
    Reflect.deleteProperty(window.navigator, 'userAgent')
  })

  it('pokazuje trzy przeglądarki i domyślnie zaznacza wykrytą', async () => {
    setUserAgent(IPHONE_UA)
    const wrapper = await mountView()

    const toggle = wrapper.get('[data-testid="install-browsers"]')
    expect(toggle.text()).toContain(pl.install.browsers.chrome)
    expect(toggle.text()).toContain(pl.install.browsers.firefox)
    expect(toggle.text()).toContain(pl.install.browsers.safari)
    // iPhone → Safari: krok z ekranem początkowym, nie instrukcja Chrome.
    expect(wrapper.text()).toContain('Do ekranu początkowego')
    expect(wrapper.text()).not.toContain('Dodaj do ekranu głównego')
  })

  it('pozwala ręcznie przełączyć przeglądarkę', async () => {
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('Dodaj do ekranu głównego')

    await selectBrowser(wrapper, pl.install.browsers.firefox)

    expect(wrapper.text()).toContain('Firefox na komputerze nie instaluje aplikacji PWA')
  })

  it('bez natywnego promptu pokazuje wskazówkę zamiast przycisku', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="install-cta"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="install-manual-hint"]').text()).toContain(pl.install.manualHint)
  })

  it('kliknięcie CTA wywołuje natywny prompt instalacji', async () => {
    controls.canInstall = true
    const wrapper = await mountView()

    await wrapper.get('[data-testid="install-cta"]').trigger('click')

    expect(controls.promptInstall).toHaveBeenCalledTimes(1)
  })

  it('po instalacji pokazuje potwierdzenie zamiast instrukcji', async () => {
    controls.installed = true
    const wrapper = await mountView()

    expect(wrapper.get('[data-testid="install-done"]').text()).toContain(pl.install.alreadyInstalled)
    expect(wrapper.find('[data-testid="install-browsers"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="install-cta"]').exists()).toBe(false)
  })
})

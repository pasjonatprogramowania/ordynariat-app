/**
 * AdminLiveMassView (#650): wbudowany panel Mszy na żywo w interfejsie admina.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QInput, Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AdminLiveMassView from '../AdminLiveMassView.vue'
import { useLiveMassStore } from '@/stores/liveMass'

const { mockLiveMass, sessionState } = vi.hoisted(() => ({
  mockLiveMass: {
    status: vi.fn(),
    ticket: vi.fn(),
    broadcasterToken: vi.fn(),
  },
  sessionState: {
    isAuthenticated: true,
    isAdmin: false,
    isSuperadmin: false,
  },
}))

vi.mock('@/stores/adminSession', () => ({
  adminClient: { url: 'http://127.0.0.1:8090' },
  adminRepos: { liveMass: mockLiveMass },
  useAdminSessionStore: () => sessionState,
}))

// Token nadawcy (#663): w panelu toast idzie przez `$q.notify` aplikacji; atrapa `Notify.create`
// pilnuje, że zapasowa ścieżka useClipboard (ADR-0068) nie jest używana.
const { notifyCreateMock } = vi.hoisted(() => ({ notifyCreateMock: vi.fn() }))
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: notifyCreateMock } }
})

async function mountView(path = '/funkcje/msza') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/funkcje/msza', name: 'admin-feature-msza', component: AdminLiveMassView },
      { path: '/logowanie', name: 'admin-login', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(AdminLiveMassView, {
    // QInput rejestrowany jawnie, żeby pole tokenu nadawcy renderowało <input>
    // (bez tego Quasar renderuje nieznany element i nie da się odczytać wartości).
    global: { plugins: [pinia, Quasar, i18n, router], components: { QInput } },
  })
  await flushPromises()
  return { wrapper, router, store: useLiveMassStore() }
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionState.isAuthenticated = true
  mockLiveMass.status.mockResolvedValue({ ok: true, data: { live: true, mode: 'machine' } })
  mockLiveMass.ticket.mockResolvedValue({ ok: true, data: { streamUrl: '/live/stream.mp3' } })
})

describe('AdminLiveMassView (#650)', () => {
  it('renderuje wspólny panel Mszy na żywo i odpytuje status przez adminRepos', async () => {
    const { wrapper, store } = await mountView()

    expect(mockLiveMass.status).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="live-mass-status"]').text()).toContain('Na żywo')
    expect(wrapper.find('[data-testid="live-mass-source-server"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="live-mass-source-address"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="live-mass-listen"]').exists()).toBe(true)

    store.dispose()
    wrapper.unmount()
  })

  it('przełącza źródło na adres bez przejścia do aplikacji pielgrzyma', async () => {
    const { wrapper, store } = await mountView()

    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    expect(wrapper.find('[data-testid="live-mass-address"]').exists()).toBe(true)

    store.dispose()
    wrapper.unmount()
  })

  it('ma przycisk „Skanuj kod QR” i paruje zeskanowany adres strumienia (#652)', async () => {
    const { wrapper, store } = await mountView()
    expect(wrapper.get('[data-testid="live-mass-scan-qr"]').attributes('label')).toBe('Skanuj kod QR')

    wrapper
      .findComponent({ name: 'ChatQrScannerDialog' })
      .vm.$emit('scanned', 'https://tunel.example.org/s/qr/stream.mp3')
    await flushPromises()
    expect(store.source).toBe('address')
    expect(store.address).toBe('https://tunel.example.org/s/qr/stream.mp3')

    store.dispose()
    wrapper.unmount()
  })

  it('link ?zrodlo=serwer ustawia źródło Serwer i czyści parametry (#652)', async () => {
    localStorage.setItem('ordynariat.liveMass.address', 'https://tunel.example.org/s/a/stream.mp3')
    const { wrapper, router, store } = await mountView('/funkcje/msza?zrodlo=serwer')
    await flushPromises()
    expect(store.source).toBe('server')
    expect(wrapper.find('[data-testid="live-mass-paired"]').exists()).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/funkcje/msza')

    store.dispose()
    wrapper.unmount()
    localStorage.clear()
  })
})

describe('AdminLiveMassView — token nadawcy (#663)', () => {
  const TOKEN = 'src.1767000000.podpis-testowy'
  const writeText = vi.fn()
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

  beforeEach(() => {
    sessionState.isAdmin = true
    sessionState.isSuperadmin = false
    writeText.mockReset()
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    mockLiveMass.broadcasterToken.mockResolvedValue({
      ok: true,
      data: { token: TOKEN, expiresAt: '2026-12-21T22:00:00.000Z', mount: '/msza.mp3' },
    })
  })

  afterEach(() => {
    sessionState.isAdmin = false
    sessionState.isSuperadmin = false
    vi.restoreAllMocks()
    // `defineProperty` nie cofa się przez restoreAllMocks — przywracamy oryginał.
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('admin generuje token, widzi go raz z godziną wygaśnięcia i nie pobiera go bez kliknięcia', async () => {
    const { wrapper, store } = await mountView()

    expect(wrapper.find('[data-testid="broadcaster-token-section"]').exists()).toBe(true)
    expect(mockLiveMass.broadcasterToken).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="broadcaster-token-value"]').exists()).toBe(false)

    await wrapper.get('[data-testid="broadcaster-token-generate"]').trigger('click')
    await flushPromises()

    expect(mockLiveMass.broadcasterToken).toHaveBeenCalledTimes(1)
    const field = wrapper.get('[data-testid="broadcaster-token-value"]')
    expect((field.element as HTMLInputElement).value).toBe(TOKEN)
    expect(wrapper.get('[data-testid="broadcaster-token-expiry"]').text()).toContain('2026')

    store.dispose()
    wrapper.unmount()
  })

  it('kopiuje token do schowka jednym kliknięciem', async () => {
    const { wrapper, store } = await mountView()
    // Panel ma globalny plugin Notify: toast idzie przez `$q.notify` aplikacji (#663).
    const appNotify = vi.fn()
    Reflect.set(wrapper.vm.$.appContext.app.config.globalProperties.$q, 'notify', appNotify)
    await wrapper.get('[data-testid="broadcaster-token-generate"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="broadcaster-token-copy"]').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith(TOKEN)
    expect(appNotify).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    expect(notifyCreateMock).not.toHaveBeenCalled()

    store.dispose()
    wrapper.unmount()
  })

  it('superadmin bez roli admin też widzi sekcję', async () => {
    sessionState.isAdmin = false
    sessionState.isSuperadmin = true
    const { wrapper, store } = await mountView()
    expect(wrapper.find('[data-testid="broadcaster-token-section"]').exists()).toBe(true)
    store.dispose()
    wrapper.unmount()
  })

  it('opiekun ani pielgrzym nie widzą sekcji i nie wołają API', async () => {
    sessionState.isAdmin = false
    sessionState.isSuperadmin = false
    const { wrapper, store } = await mountView()
    expect(wrapper.find('[data-testid="broadcaster-token-section"]').exists()).toBe(false)
    expect(mockLiveMass.broadcasterToken).not.toHaveBeenCalled()
    store.dispose()
    wrapper.unmount()
  })

  it('503 pokazuje komunikat o braku konfiguracji transmisji na serwerze', async () => {
    mockLiveMass.broadcasterToken.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd serwera', status: 503, retryable: true },
    })
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-testid="broadcaster-token-generate"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="broadcaster-token-error"]').text()).toContain(
      'Transmisja nie jest skonfigurowana na serwerze',
    )
    expect(wrapper.find('[data-testid="broadcaster-token-value"]').exists()).toBe(false)

    store.dispose()
    wrapper.unmount()
  })

  it('403 pokazuje komunikat o braku uprawnień', async () => {
    mockLiveMass.broadcasterToken.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'forbidden', message: 'Brak dostępu', status: 403, retryable: false },
    })
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-testid="broadcaster-token-generate"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="broadcaster-token-error"]').text()).toContain(
      'Token nadawcy może wygenerować tylko administrator',
    )

    store.dispose()
    wrapper.unmount()
  })

  it('token nie trafia do localStorage, sessionStorage, adresu URL ani konsoli', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    )
    const { wrapper, router, store } = await mountView()
    await wrapper.get('[data-testid="broadcaster-token-generate"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="broadcaster-token-copy"]').trigger('click')
    await flushPromises()

    for (const call of setItem.mock.calls) expect(String(call[1])).not.toContain(TOKEN)
    for (let i = 0; i < localStorage.length; i += 1) {
      expect(localStorage.getItem(localStorage.key(i) ?? '')).not.toContain(TOKEN)
    }
    for (let i = 0; i < sessionStorage.length; i += 1) {
      expect(sessionStorage.getItem(sessionStorage.key(i) ?? '')).not.toContain(TOKEN)
    }
    expect(router.currentRoute.value.fullPath).not.toContain(TOKEN)
    expect(window.location.href).not.toContain(TOKEN)
    // Ostrzeżenia Vue o niezarejestrowanych komponentach Quasara w teście
    // cytują propsy rodzica, więc mogą zawierać token - to szum środowiska
    // testowego, nie log aplikacji. Sprawdzamy każdy inny komunikat.
    const logged = (calls: unknown[][]): string =>
      JSON.stringify(calls.filter((call) => !String(call[0]).startsWith('[Vue warn]')))
    for (const spy of consoleSpies) expect(logged(spy.mock.calls)).not.toContain(TOKEN)

    store.dispose()
    wrapper.unmount()
  })
})

describe('AdminLiveMassView - status przy źródle Adres / Tunel (#664)', () => {
  beforeEach(() => {
    localStorage.clear()
    mockLiveMass.status.mockResolvedValue({ ok: true, data: { live: false, mode: 'machine' } })
  })

  it('Serwer: chip „Brak transmisji” bez zmian', async () => {
    const { wrapper, store } = await mountView()
    expect(wrapper.get('[data-testid="live-mass-status"]').text()).toContain('Brak transmisji')
    expect(wrapper.find('[data-testid="live-mass-connection"]').exists()).toBe(false)

    store.dispose()
    wrapper.unmount()
  })

  it('Adres po kodzie QR: stan odtwarzacza zamiast „Brak transmisji” i bez pollingu statusu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      const { wrapper, store } = await mountView()
      expect(mockLiveMass.status).toHaveBeenCalledTimes(1)

      wrapper
        .findComponent({ name: 'ChatQrScannerDialog' })
        .vm.$emit('scanned', 'https://tunel.example.org/s/qr/stream.mp3')
      await flushPromises()
      expect(wrapper.find('[data-testid="live-mass-status"]').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Brak transmisji')
      expect(wrapper.text()).not.toContain('Transmisja jeszcze się nie zaczęła')
      expect(wrapper.get('[data-testid="live-mass-connection"]').text()).toContain('Gotowe do połączenia')
      await vi.advanceTimersByTimeAsync(30_000)
      expect(mockLiveMass.status).toHaveBeenCalledTimes(1)

      await wrapper.get('[data-testid="live-mass-source-server"]').trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(mockLiveMass.status).toHaveBeenCalledTimes(3)

      store.dispose()
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

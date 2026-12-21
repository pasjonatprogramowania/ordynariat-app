/**
 * AdminLiveMassView (#650): wbudowany panel Mszy na żywo w interfejsie admina.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AdminLiveMassView from '../AdminLiveMassView.vue'
import { useLiveMassStore } from '@/stores/liveMass'

const { mockLiveMass, sessionState } = vi.hoisted(() => ({
  mockLiveMass: {
    status: vi.fn(),
    ticket: vi.fn(),
  },
  sessionState: {
    isAuthenticated: true,
  },
}))

vi.mock('@/stores/adminSession', () => ({
  adminClient: { url: 'http://127.0.0.1:8090' },
  adminRepos: { liveMass: mockLiveMass },
  useAdminSessionStore: () => sessionState,
}))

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
    global: { plugins: [pinia, Quasar, i18n, router] },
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

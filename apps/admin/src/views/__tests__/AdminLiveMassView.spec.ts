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

async function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/funkcje/msza', name: 'admin-feature-msza', component: AdminLiveMassView },
      { path: '/logowanie', name: 'admin-login', component: { template: '<div />' } },
    ],
  })
  await router.push('/funkcje/msza')
  await router.isReady()
  const wrapper = mount(AdminLiveMassView, {
    global: { plugins: [pinia, Quasar, i18n, router] },
  })
  await flushPromises()
  return { wrapper, store: useLiveMassStore() }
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
})

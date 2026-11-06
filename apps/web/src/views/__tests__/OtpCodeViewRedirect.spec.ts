import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QIcon, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import OtpCodeView from '../OtpCodeView.vue'

const { sessionState } = vi.hoisted(() => ({
  sessionState: {
    isDemoPending: false,
    pendingOtpId: 'otp-1',
    user: { id: 'u1', email: 'jan@example.com', role: 'user' },
    resendAvailableAt: 0,
    verifyOtp: vi.fn(),
    requestOtp: vi.fn(),
    handoffToAdmin: vi.fn(),
  },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => sessionState,
}))

async function mountOtp(redirect?: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
      { path: '/logowanie/kod', name: 'logowanie-kod', component: OtpCodeView },
      { path: '/mapa', name: 'mapa', component: { template: '<div />' } },
      { path: '/moje-konto', name: 'moje-konto', component: { template: '<div />' } },
    ],
  })
  await router.push({
    name: 'logowanie-kod',
    query: redirect ? { redirect } : {},
  })
  await router.isReady()
  const wrapper = mount(OtpCodeView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QIcon },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('OtpCodeView - powrót po logowaniu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionState.verifyOtp.mockReset()
    sessionState.verifyOtp.mockResolvedValue({ ok: true, data: {} })
  })

  it('po OTP wraca na pierwotną trasę z ?redirect=', async () => {
    const { wrapper, router } = await mountOtp('/mapa')

    await wrapper.get('input[data-testid="otp-code-input"]').setValue('123456')
    await wrapper.get('[data-testid="otp-verify"]').trigger('click')
    await flushPromises()

    expect(sessionState.verifyOtp).toHaveBeenCalledWith('123456')
    expect(router.currentRoute.value.path).toBe('/mapa')
  })

  it('bez celu logowania trafia na konto', async () => {
    const { wrapper, router } = await mountOtp()

    await wrapper.get('input[data-testid="otp-code-input"]').setValue('123456')
    await wrapper.get('[data-testid="otp-verify"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('moje-konto')
  })
})

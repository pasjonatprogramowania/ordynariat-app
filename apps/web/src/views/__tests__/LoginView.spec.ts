/**
 * LoginView: e-mail walidowany na blur (feedback przed kliknięciem).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QInput, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import LoginView from '../LoginView.vue'

const { sessionState } = vi.hoisted(() => ({
  sessionState: { requestOtp: vi.fn() },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => sessionState,
}))

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/logowanie', name: 'logowanie', component: LoginView },
      { path: '/logowanie-kod', name: 'logowanie-kod', component: { template: '<div />' } },
      { path: '/plan', name: 'plan', component: { template: '<div />' } },
      { path: '/modlitwy', name: 'modlitwy', component: { template: '<div />' } },
    ],
  })
  await router.push('/logowanie')
  await router.isReady()

  const wrapper = mount(LoginView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QInput },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('LoginView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionState.requestOtp.mockReset()
    sessionState.requestOtp.mockResolvedValue({ ok: true, data: { otpId: 'otp1' } })
  })

  it('blur z błędnym e-mailem pokazuje błąd przy polu zanim klikniesz', async () => {
    const { wrapper } = await mountView()

    await wrapper.get('input[name="email"]').setValue('nie-email')
    await wrapper.findComponent(QInput).vm.$emit('blur')
    await flushPromises()

    expect(wrapper.find('.q-field--error').exists()).toBe(true)
    expect(sessionState.requestOtp).not.toHaveBeenCalled()
  })

  it('blur z poprawnym e-mailem nie pokazuje błędu, submit woła API', async () => {
    const { wrapper, router } = await mountView()

    await wrapper.get('input[name="email"]').setValue('jan@example.com')
    await wrapper.findComponent(QInput).vm.$emit('blur')
    await flushPromises()

    expect(wrapper.find('.q-field--error').exists()).toBe(false)

    await wrapper.get('[data-testid="login-submit"]').trigger('click')
    await flushPromises()

    expect(sessionState.requestOtp).toHaveBeenCalledWith('jan@example.com')
    expect(router.currentRoute.value.name).toBe('logowanie-kod')
  })

  it('przycisk "Kontynuuj bez logowania" kieruje do publicznego widoku Modlitwy (bez pętli redirect na /plan)', async () => {
    const { wrapper } = await mountView()
    const links = wrapper.findAll('a')
    const cancel = links.find((a) => a.text().includes('Kontynuuj bez logowania'))
    expect(cancel).toBeDefined()
    expect(cancel?.attributes('href')).toBe('/modlitwy')
  })
})

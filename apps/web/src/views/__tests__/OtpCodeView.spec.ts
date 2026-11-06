import { flushPromises, mount } from '@vue/test-utils'
import { pendingOtpKey } from '@ordynariat/shared'
import { Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import OtpCodeView from '../OtpCodeView.vue'

async function mountOtpView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
      { path: '/logowanie/kod', name: 'logowanie-kod', component: OtpCodeView },
    ],
  })
  await router.push('/logowanie/kod')
  await router.isReady()

  const wrapper = mount(OtpCodeView, {
    global: { plugins: [Quasar, i18n, router] },
  })
  await flushPromises()
  return { router, wrapper }
}

describe('OtpCodeView', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('bez oczekującego OTP wraca na logowanie z komunikatem', async () => {
    const { router } = await mountOtpView()

    expect(router.currentRoute.value.name).toBe('logowanie')
    expect(router.currentRoute.value.query.expired).toBe('1')
  })

  it('z zapisanym OTP zostaje na ekranie kodu', async () => {
    localStorage.setItem(
      pendingOtpKey('web'),
      JSON.stringify({
        email: 'a@example.com',
        otpId: 'otp-1',
        resendAvailableAt: Date.now() + 42_000,
        expiresAt: Date.now() + 15 * 60 * 1000,
      }),
    )

    const { router } = await mountOtpView()

    expect(router.currentRoute.value.name).toBe('logowanie-kod')
  })
})

/**
 * Wylogowanie z panelu: pełny przepływ App.vue/NoAccessView.
 *
 * Root cause zgłoszeń „nie da się wyjść z panelu": sam `logout()` czyści
 * sesję poprawnie, ale NoAccessView nie czyścił kontekstu pielgrzymki
 * (rozjazd z App.vue), a /logowanie i /brak-dostepu nie miały żadnej drogi
 * do aplikacji pielgrzyma (osobna aplikacja - zwykły <a>, nie trasa).
 * Asercje na testid/href, nie na tekście (klucz `auth.userLogin` doda
 * właściciel locales w osobnym zakresie).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { pendingOtpKey } from '@ordynariat/shared'
import { createPinia, setActivePinia } from 'pinia'
import { QBanner, QBtn, QInput, Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import { ADMIN_PILGRIMAGE_KEY } from '@/stores/selectedPilgrimage'
import LoginView from '@/views/LoginView.vue'
import NoAccessView from '@/views/NoAccessView.vue'

const ADMIN_TOKEN = 'ordynariat:admin:token'
const ADMIN_USER = 'ordynariat:admin:user'
const WEB_TOKEN = 'ordynariat:web:token'

const seedAdminSession = (): void => {
  localStorage.setItem(ADMIN_TOKEN, 'token-organizatora')
  localStorage.setItem(ADMIN_USER, JSON.stringify({ id: 'a1', email: 'o@example.com', role: 'admin' }))
  localStorage.setItem(
    ADMIN_PILGRIMAGE_KEY,
    JSON.stringify({ id: 'p1', name: 'Pielgrzymka', selectedAt: new Date().toISOString() }),
  )
  localStorage.setItem(
    pendingOtpKey('admin'),
    JSON.stringify({
      email: 'o@example.com',
      otpId: 'otp-1',
      resendAvailableAt: Date.now() + 42_000,
      expiresAt: Date.now() + 15 * 60 * 1000,
    }),
  )
  localStorage.setItem(WEB_TOKEN, 'token-pielgrzyma')
}

const testRouter = async (path: string) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/logowanie', name: 'admin-login', component: { template: '<div />' } },
      { path: '/brak-dostepu', name: 'admin-no-access', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

const liveWrappers: { unmount: () => void }[] = []

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  while (liveWrappers.length) liveWrappers.pop()?.unmount()
  document.body.innerHTML = ''
})

describe('wylogowanie z ekranu braku dostępu', () => {
  it('czyści sesję, kontekst i pending - jak przepływ App.vue', async () => {
    seedAdminSession()
    const router = await testRouter('/brak-dostepu')
    const wrapper = mount(NoAccessView, {
      global: {
        plugins: [Quasar, i18n, router, createPinia()],
        components: { QBanner, QBtn },
      },
    })
    liveWrappers.push(wrapper)
    await flushPromises()

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(localStorage.getItem(ADMIN_TOKEN)).toBeNull()
    expect(localStorage.getItem(ADMIN_USER)).toBeNull()
    expect(localStorage.getItem(ADMIN_PILGRIMAGE_KEY)).toBeNull()
    expect(localStorage.getItem(pendingOtpKey('admin'))).toBeNull()
    // Sesja pielgrzyma na tym samym urządzeniu zostaje (A-05).
    expect(localStorage.getItem(WEB_TOKEN)).toBe('token-pielgrzyma')
    expect(router.currentRoute.value.name).toBe('admin-login')
  })

  it('negatywny: ekran braku dostępu ma drogę do aplikacji pielgrzyma', async () => {
    const router = await testRouter('/brak-dostepu')
    const wrapper = mount(NoAccessView, {
      global: {
        plugins: [Quasar, i18n, router, createPinia()],
        components: { QBanner, QBtn },
      },
    })
    liveWrappers.push(wrapper)
    await flushPromises()

    const link = wrapper.get('[data-testid="admin-no-access-as-user"]')
    expect(link.attributes('href')).toBe('/logowanie?switch=1')
  })
})

describe('ekran logowania panelu', () => {
  it('ma drogę do aplikacji pielgrzyma (osobna aplikacja, zwykły href)', async () => {
    const router = await testRouter('/logowanie')
    const wrapper = mount(LoginView, {
      global: {
        plugins: [Quasar, i18n, router, createPinia()],
        components: { QBanner, QBtn, QInput },
      },
    })
    liveWrappers.push(wrapper)
    await flushPromises()

    const link = wrapper.get('[data-testid="admin-login-as-user"]')
    expect(link.attributes('href')).toBe('/logowanie?switch=1')
  })

  it('nie pokazuje komunikatu Sesja wygasła przy zwykłym ?redirect= bez reason=expired', async () => {
    const router = await testRouter('/logowanie?redirect=%2Fpielgrzymki')
    const wrapper = mount(LoginView, {
      global: {
        plugins: [Quasar, i18n, router, createPinia()],
        components: { QBanner, QBtn, QInput },
      },
    })
    liveWrappers.push(wrapper)
    await flushPromises()

    expect(wrapper.text()).not.toContain(String(i18n.global.t('auth.sessionExpired')))

    await router.replace('/logowanie?redirect=%2Fpielgrzymki&reason=expired')
    await flushPromises()
    expect(wrapper.text()).toContain(String(i18n.global.t('auth.sessionExpired')))
  })
})

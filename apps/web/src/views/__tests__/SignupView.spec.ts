/**
 * PR-01: widok zapisu musi obsłużyć gościa (publiczna lista) i zalogowanego
 * (rekord powiązany z `user`). Test komponentowy nie dotyka sieci - repozytoria
 * są atrapami.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCheckbox, QForm, QInput, QSelect, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SignupView from '../SignupView.vue'

const { repos } = vi.hoisted(() => ({
  repos: {
    pilgrimages: { publicSignupOptions: vi.fn() },
    participants: { create: vi.fn() },
  },
}))

const sessionState = {
  isAuthenticated: false,
  userId: null as string | null,
  loadRepos: vi.fn(async () => repos),
}

const pilgrimageState = {
  active: null as null | { id: string; name: string; enrollmentOpen: boolean; privacyPolicyUrl?: string },
  loading: false,
}

vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))
vi.mock('@/stores/pilgrimage', () => ({ usePilgrimageStore: () => pilgrimageState }))
vi.mock('@/app/queue', () => ({ writeQueue: { enqueue: vi.fn() } }))
vi.mock('@/app/composables/useUpdatePrompt', () => ({
  useUpdatePrompt: () => ({ registerDirtyGuard: () => () => undefined }),
}))

const openPilgrimage = {
  id: 'p1',
  name: 'Pielgrzymka otwarta',
  slug: 'otwarta-2026',
  startDate: '2026-08-15',
  endDate: '2026-08-20',
  enrollmentOpen: true,
}

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/zapis', name: 'zapis', component: SignupView },
      { path: '/moje-konto', name: 'moje-konto', component: { template: '<div />' } },
    ],
  })
  await router.push('/zapis')
  await router.isReady()

  const wrapper = mount(SignupView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QCheckbox, QForm, QInput, QSelect },
    },
  })
  await flushPromises()
  return wrapper
}

const fillRequired = async (wrapper: Awaited<ReturnType<typeof mountView>>, email: string) => {
  await wrapper.get('input[name="first-name"]').setValue('Jan')
  await wrapper.get('input[name="last-name"]').setValue('Przykładowy')
  await wrapper.get('input[name="email"]').setValue(email)
  await wrapper.get('input[name="phone"]').setValue('600100200')
  const consent = wrapper.get('[data-testid="consent-processing"]').findComponent({ name: 'QCheckbox' })
  consent.vm.$emit('update:modelValue', true)
  await flushPromises()
}

describe('SignupView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionState.isAuthenticated = false
    sessionState.userId = null
    pilgrimageState.active = null
    pilgrimageState.loading = false
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    repos.pilgrimages.publicSignupOptions.mockReset()
    repos.participants.create.mockReset()
    repos.pilgrimages.publicSignupOptions.mockResolvedValue({ ok: true, data: [openPilgrimage] })
    repos.participants.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('gość widzi publiczną listę i formularz zapisu', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="signup-pilgrimage"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="registration-form"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Pielgrzymka otwarta')
  })

  it('zalogowany zapis wysyła userId i prowadzi do konta', async () => {
    sessionState.isAuthenticated = true
    sessionState.userId = 'u1'
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(repos.participants.create).toHaveBeenCalledWith(
      expect.objectContaining({ pilgrimageId: 'p1', userId: 'u1' }),
      expect.anything(),
    )
    expect(wrapper.find('[data-testid="signup-done"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="signup-account-link"]').exists()).toBe(true)
  })

  it('403 zamienia się w czytelny komunikat o zamkniętych zapisach', async () => {
    sessionState.isAuthenticated = true
    sessionState.userId = 'u1'
    repos.participants.create.mockResolvedValue({
      ok: false,
      error: { kind: 'forbidden', message: 'Forbidden', status: 403, retryable: false },
    })
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Zapisy na tę pielgrzymkę są zamknięte lub nie masz do niej dostępu.')
  })
})

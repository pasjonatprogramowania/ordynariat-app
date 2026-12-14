import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import AccountAdminView from '../AccountAdminView.vue'

/** Powiadomienie po zapisie nie jest przedmiotem tych testów - atrapa zamiast pełnego Notify. */
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const quasarComponents = { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput }

const { session, repos, live } = vi.hoisted(() => {
  const session = {
    isAuthenticated: true,
    canEdit: true,
    isStaff: true,
    user: { id: 'u1', name: 'Anna Kowalska', email: 'admin@example.com', phone: '', role: 'admin' },
    updateUser: vi.fn(),
    logoutAllDevices: vi.fn(),
  }
  return {
    session,
    repos: {
      auth: { updateProfile: vi.fn() },
    },
    /** Widok dostaje proxy reaktywne (jak prawdziwa sesja Pinia); testy zmieniają przez nie `user`. */
    live: { session },
  }
})

vi.mock('@/stores/adminSession', async () => {
  const { reactive } = await import('vue')
  live.session = reactive(session)
  return { useAdminSessionStore: () => live.session, adminRepos: repos }
})

async function mountView(mode: 'edit' | 'preview') {
  setActivePinia(createPinia())
  useAdminViewModeStore().setMode(mode)
  const wrapper = mount(AccountAdminView, {
    global: { plugins: [Quasar, i18n], components: quasarComponents },
  })
  await flushPromises()
  return wrapper
}

describe('AccountAdminView - moje konto administratora', () => {
  beforeEach(() => {
    live.session.user = {
      id: 'u1',
      name: 'Anna Kowalska',
      email: 'admin@example.com',
      phone: '',
      role: 'admin',
    }
    session.updateUser.mockReset()
    session.logoutAllDevices.mockReset()
    session.logoutAllDevices.mockResolvedValue({ ok: true, data: { ok: true } })
    repos.auth.updateProfile.mockReset()
    repos.auth.updateProfile.mockResolvedValue({
      ok: true,
      data: { id: 'u1', name: 'Anna Nowak', phone: '' },
    })
  })

  it('po zapisie imię i telefon są aktualizowane w sesji', async () => {
    const wrapper = await mountView('edit')
    wrapper.findComponent({ name: 'QInput' }).vm.$emit('update:modelValue', 'Anna Nowak')
    await wrapper.find('[data-testid="admin-account-save"]').trigger('click')
    await flushPromises()
    expect(session.updateUser).toHaveBeenCalledWith({ name: 'Anna Nowak', phone: '' })
  })

  it('pokazuje e-mail logowania tylko do odczytu, a imię w polu', async () => {
    const wrapper = await mountView('edit')
    expect(wrapper.find('[data-testid="admin-account-email"]').text()).toContain('admin@example.com')
    // Quasar przenosi data-testid na natywny <input>; pole imienia to pierwszy QInput.
    const name = wrapper.findAllComponents(QInput)[0]?.find('input')
    expect((name?.element as HTMLInputElement | undefined)?.value).toBe('Anna Kowalska')
  })

  it('zapis wysyła zmienione imię przez repozytorium auth', async () => {
    const wrapper = await mountView('edit')
    wrapper.findComponent({ name: 'QInput' }).vm.$emit('update:modelValue', 'Anna Nowak')
    await wrapper.find('[data-testid="admin-account-save"]').trigger('click')
    await flushPromises()
    expect(repos.auth.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Anna Nowak' }))
  })

  it('puste imię nie wysyła zapisu', async () => {
    const wrapper = await mountView('edit')
    wrapper.findAllComponents(QInput)[0]?.vm.$emit('update:modelValue', '   ')
    await wrapper.find('[data-testid="admin-account-save"]').trigger('click')
    await flushPromises()
    expect(repos.auth.updateProfile).not.toHaveBeenCalled()
  })

  it('ponowne wczytanie sesji tego samego konta nie kasuje wpisanego imienia', async () => {
    const wrapper = await mountView('edit')
    wrapper.findComponent({ name: 'QInput' }).vm.$emit('update:modelValue', 'Anna Nowak')
    await flushPromises()
    live.session.user = { ...live.session.user, name: 'Anna z serwera' }
    await flushPromises()
    expect(wrapper.findComponent({ name: 'QInput' }).props('modelValue')).toBe('Anna Nowak')
  })

  it('zmiana konta wczytuje imię nowego użytkownika', async () => {
    const wrapper = await mountView('edit')
    live.session.user = {
      id: 'u2',
      name: 'Piotr Zieliński',
      email: 'piotr@example.com',
      phone: '',
      role: 'admin',
    }
    await flushPromises()
    expect(wrapper.findComponent({ name: 'QInput' }).props('modelValue')).toBe('Piotr Zieliński')
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('w trybie podglądu pola są tylko do odczytu i nie ma przycisku zapisu', async () => {
    const wrapper = await mountView('preview')
    expect(wrapper.find('[data-testid="admin-account-save"]').exists()).toBe(false)
    expect(wrapper.findAllComponents(QInput).every((input) => input.props('readonly') === true)).toBe(true)
  })

  it('wylogowanie ze wszystkich urządzeń po potwierdzeniu wywołuje logoutAllDevices', async () => {
    const wrapper = await mountView('edit')
    await wrapper.find('[data-testid="admin-account-logout-all"]').trigger('click')
    await flushPromises()
    const confirmBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="admin-account-logout-all-confirm"]',
    )
    expect(confirmBtn).not.toBeNull()
    confirmBtn?.click()
    await flushPromises()
    expect(session.logoutAllDevices).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})

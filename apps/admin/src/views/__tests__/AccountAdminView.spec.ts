import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QInput, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import AccountAdminView from '../AccountAdminView.vue'

/** Powiadomienie po zapisie nie jest przedmiotem tych testów - atrapa zamiast pełnego Notify. */
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const quasarComponents = { QBanner, QBtn, QInput }

const { session, repos } = vi.hoisted(() => ({
  session: {
    canEdit: true,
    isStaff: true,
    user: { id: 'u1', name: 'Anna Kowalska', email: 'admin@example.com', phone: '', role: 'admin' },
    updateUser: vi.fn(),
  },
  repos: {
    auth: { updateProfile: vi.fn() },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => session,
  adminRepos: repos,
}))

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
    session.updateUser.mockReset()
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

  it('w trybie podglądu pola są tylko do odczytu i nie ma przycisku zapisu', async () => {
    const wrapper = await mountView('preview')
    expect(wrapper.find('[data-testid="admin-account-save"]').exists()).toBe(false)
    expect(wrapper.findAllComponents(QInput).every((input) => input.props('readonly') === true)).toBe(true)
  })
})

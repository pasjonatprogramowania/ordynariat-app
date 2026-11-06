import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QIcon, QInput, QSelect, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AccountView from '../AccountView.vue'

const participant = {
  id: 'part1',
  pilgrimage: 'p1',
  firstName: 'Jan',
  lastName: 'Przykładowy',
  email: 'jan@example.com',
  phone: '+48 000 000 001',
  shirtSize: 'L',
  emergencyContactName: 'Anna Przykładowa',
  emergencyContactPhone: '+48 000 000 002',
  status: 'confirmed',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const { sessionState, repos } = vi.hoisted(() => ({
  sessionState: {
    isAuthenticated: true,
    userId: 'u1',
    user: {
      id: 'u1',
      email: 'jan@example.com',
      role: 'user',
    },
    refreshUser: vi.fn(),
    loadRepos: vi.fn(),
    saveProfile: vi.fn(),
  },
  repos: {
    participants: { getMine: vi.fn(), update: vi.fn() },
    groups: { getById: vi.fn() },
  },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => sessionState,
}))

async function mountAccount() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/moje-konto', name: 'moje-konto', component: AccountView },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push('/moje-konto')
  await router.isReady()

  const wrapper = mount(AccountView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QCard, QIcon, QInput, QSelect },
    },
  })
  await flushPromises()
  return wrapper
}

describe('AccountView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.participants.getMine.mockReset()
    repos.participants.update.mockReset()
    repos.groups.getById.mockReset()
    sessionState.refreshUser.mockReset()
    sessionState.loadRepos.mockReset()
    sessionState.refreshUser.mockResolvedValue({ ok: true })
    sessionState.loadRepos.mockResolvedValue(repos)
    repos.participants.getMine.mockResolvedValue({ ok: true, data: [participant] })
  })

  it('wypełnia formularz zapisanymi danymi po wczytaniu konta', async () => {
    const wrapper = await mountAccount()

    const card = wrapper.get('[data-testid="account-contact-card"]')
    expect(card.find('input[name="phone"]').element).toHaveProperty('value', '+48 000 000 001')
    expect(card.find('input[name="emergency-contact-name"]').element).toHaveProperty(
      'value',
      'Anna Przykładowa',
    )
    expect(card.find('input[name="emergency-contact-phone"]').element).toHaveProperty(
      'value',
      '+48 000 000 002',
    )
  })

  it('zapis jednego pola nie zeruje pozostałych danych', async () => {
    repos.participants.update.mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({
      ok: true,
      data: { ...participant, ...patch },
    }))
    const wrapper = await mountAccount()

    await wrapper.find('input[name="emergency-contact-name"]').setValue('Nowy Kontakt')
    await wrapper.get('[data-testid="account-save-contact"]').trigger('click')
    await flushPromises()

    expect(repos.participants.update).toHaveBeenCalledWith('part1', {
      emergencyContactName: 'Nowy Kontakt',
    })
  })
})

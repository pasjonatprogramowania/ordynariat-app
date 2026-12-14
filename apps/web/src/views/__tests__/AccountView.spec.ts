/**
 * Moje konto jest READ-ONLY: wyświetla wszystkie dane z formularza i z bazy,
 * bez żadnych opcji zapisu.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QIcon, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AccountView from '../AccountView.vue'

const participant = {
  id: 'part1',
  pilgrimage: 'p1',
  group: 'g1',
  firstName: 'Jan',
  lastName: 'Przykładowy',
  email: 'jan@example.com',
  phone: '+48 000 000 001',
  birthDate: '1990-05-01',
  militaryUnit: 'JW 1234',
  rank: 'szer.',
  position: 'Kierowca',
  status: 'confirmed',
  consentProcessing: true,
  consentImage: false,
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
  },
  repos: {
    participants: { getMine: vi.fn() },
    groups: { getById: vi.fn() },
    pilgrimages: { getById: vi.fn() },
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
      components: { QBanner, QBtn, QCard, QIcon },
    },
  })
  await flushPromises()
  return wrapper
}

describe('AccountView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.participants.getMine.mockReset()
    repos.groups.getById.mockReset()
    repos.pilgrimages.getById.mockReset()
    sessionState.refreshUser.mockReset()
    sessionState.loadRepos.mockReset()
    sessionState.isAuthenticated = true
    sessionState.refreshUser.mockResolvedValue({ ok: true })
    sessionState.loadRepos.mockResolvedValue(repos)
    repos.participants.getMine.mockResolvedValue({ ok: true, data: [participant] })
    repos.groups.getById.mockResolvedValue({ ok: true, data: { id: 'g1', name: 'Grupa 1' } })
    repos.pilgrimages.getById.mockResolvedValue({ ok: true, data: { id: 'p1', name: 'Pielgrzymka 2026' } })
  })

  it('nie ma żadnych przycisków zapisu ani pól edycji', async () => {
    const wrapper = await mountAccount()

    expect(wrapper.find('[data-testid="account-save-profile"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-save-contact"]').exists()).toBe(false)
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.find('button[type="submit"]').exists()).toBe(false)
  })

  it('pokazuje dane osobowe: imię, nazwisko, e-mail, telefon, datę urodzenia', async () => {
    const wrapper = await mountAccount()
    const card = wrapper.get('[data-testid="account-contact-card"]').text()

    expect(card).toContain('Jan Przykładowy')
    expect(card).toContain('jan@example.com')
    expect(card).toContain('+48 000 000 001')
    expect(card).toContain('1990-05-01')
  })

  it('pokazuje jednostkę, stopień i stanowisko', async () => {
    const wrapper = await mountAccount()
    const card = wrapper.get('[data-testid="account-contact-card"]').text()

    expect(card).toContain('JW 1234')
    expect(card).toContain('szer.')
    expect(card).toContain('Kierowca')
  })

  it('pokazuje pielgrzymkę, status zapisu i grupę', async () => {
    const wrapper = await mountAccount()
    const card = wrapper.get('[data-testid="account-signup"]').text()

    expect(card).toContain('Pielgrzymka 2026')
    expect(card).toContain('Grupa 1')
    expect(wrapper.find('[data-testid="account-signup-status"]').exists()).toBe(true)
  })

  it('pokazuje zgody: przetwarzanie tak, wizerunek nie', async () => {
    const wrapper = await mountAccount()
    const card = wrapper.get('[data-testid="account-contact-card"]').text()

    expect(card).toContain('Tak')
    expect(card).toContain('Nie')
  })

  it('niezalogowany widzi EmptyState zamiast danych', async () => {
    sessionState.isAuthenticated = false
    repos.participants.getMine.mockResolvedValue({ ok: true, data: [] })
    const wrapper = await mountAccount()

    expect(wrapper.find('[data-testid="account-signup"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-contact-card"]').exists()).toBe(false)
  })

  it('gdy nazwa użytkownika z API jest pustym ciągiem, nagłówek nadal wyświetla e-mail', async () => {
    const prevUser = sessionState.user
    sessionState.user = { ...prevUser, name: '' } as typeof prevUser
    repos.participants.getMine.mockResolvedValue({ ok: true, data: [] })
    try {
      const wrapper = await mountAccount()
      expect(wrapper.text()).toContain('jan@example.com')
    } finally {
      sessionState.user = prevUser
    }
  })
})

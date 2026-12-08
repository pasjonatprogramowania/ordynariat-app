import { flushPromises, mount } from '@vue/test-utils'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { QBanner, QBtn, QCard, QIcon, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useOfflineStore } from '@/stores/offline'
import ContactView from '../ContactView.vue'

const sessionState = { isAuthenticated: false }

const { repos } = vi.hoisted(() => ({
  repos: { people: { list: vi.fn() } },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({
    get isAuthenticated() {
      return sessionState.isAuthenticated
    },
    loadRepos: async () => repos,
  }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'p1' } }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

async function mountContactView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/kontakt', name: 'kontakt', component: ContactView },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push('/kontakt')
  await router.isReady()

  const wrapper = mount(ContactView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QCard, QIcon, QPage: QPageStub },
    },
  })
  await flushPromises()
  return wrapper
}

describe('ContactView', () => {
  beforeEach(() => {
    sessionState.isAuthenticated = false
    repos.people.list.mockReset()
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('gość widzi komunikat o logowaniu i nie ma żądań do API', async () => {
    const wrapper = await mountContactView()

    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Zaloguj się, aby zobaczyć kontakty pielgrzymki.')
    expect(repos.people.list).not.toHaveBeenCalled()
  })

  it('zalogowany widzi osoby z API i link tel:', async () => {
    sessionState.isAuthenticated = true
    repos.people.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'c1',
          pilgrimage: 'p1',
          name: 'Jan Przykładowy',
          role: 'Koordynator trasy',
          phone: '+48 000 000 001',
          email: 'jan@example.com',
          notes: 'Dostępny 8:00-20:00',
        },
      ],
    })

    const wrapper = await mountContactView()

    expect(repos.people.list).toHaveBeenCalledWith('p1')
    expect(wrapper.text()).toContain('Jan Przykładowy')
    expect(wrapper.text()).toContain('Koordynator trasy')
    expect(wrapper.text()).toContain('Dostępny 8:00-20:00')
    expect(wrapper.find('a[href="tel:+48000000001"]').exists()).toBe(true)
    expect(wrapper.find('a[href="mailto:jan@example.com"]').exists()).toBe(true)
  })

  it('pusta lista pokazuje pusty stan', async () => {
    sessionState.isAuthenticated = true
    repos.people.list.mockResolvedValue({ ok: true, data: [] })

    const wrapper = await mountContactView()

    expect(repos.people.list).toHaveBeenCalledWith('p1')
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Brak kontaktów dla tej pielgrzymki.')
  })

  it('błąd API z zapisanymi kontaktami pokazuje migawkę z oznaczeniem offline', async () => {
    sessionState.isAuthenticated = true
    useOfflineStore().savePilgrimageData({
      contacts: [
        {
          id: 'c1',
          pilgrimage: 'p1',
          name: 'Jan Przykładowy',
          role: 'Koordynator trasy',
          phone: '+48 000 000 001',
          email: 'jan@example.com',
        },
      ],
      documents: [],
    })
    repos.people.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci' } })

    const wrapper = await mountContactView()

    expect(wrapper.text()).toContain('Jan Przykładowy')
    expect(wrapper.find('[data-testid="contact-offline-hint"]').exists()).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('NEGATYWNY: błąd API bez zapisanych kontaktów pokazuje błąd bez oznaczenia offline', async () => {
    sessionState.isAuthenticated = true
    repos.people.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci' } })

    const wrapper = await mountContactView()

    expect(wrapper.text()).toContain('Brak sieci')
    expect(wrapper.find('[data-testid="contact-offline-hint"]').exists()).toBe(false)
  })

  it('udane pobranie automatycznie zapisuje kontakty lokalnie i działa offline bez dodatkowej akcji', async () => {
    sessionState.isAuthenticated = true
    repos.people.list.mockResolvedValueOnce({
      ok: true,
      data: [
        {
          id: 'c2',
          pilgrimage: 'p1',
          name: 'Anna Kowalska',
          role: 'Służba zdrowia',
          phone: '+48 000 000 002',
        },
      ],
    })

    const first = await mountContactView()
    expect(first.text()).toContain('Anna Kowalska')
    first.unmount()

    repos.people.list.mockResolvedValueOnce({ ok: false, error: { message: 'Brak sieci' } })
    const offline = await mountContactView()
    expect(offline.text()).toContain('Anna Kowalska')
    expect(offline.find('[data-testid="contact-offline-hint"]').exists()).toBe(true)
  })

  it('NEGATYWNY: odpowiedź po wylogowaniu nie zapisuje kontaktów w migawce', async () => {
    sessionState.isAuthenticated = true
    let resolveList!: (value: unknown) => void
    repos.people.list.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve
      }),
    )
    await mountContactView()

    sessionState.isAuthenticated = false
    resolveList({
      ok: true,
      data: [{ id: 'c1', pilgrimage: 'p1', name: 'Anna Kowalska', phone: '+48 000 000 001' }],
    })
    await flushPromises()

    expect(useOfflineStore().contacts).toEqual([])
  })
})

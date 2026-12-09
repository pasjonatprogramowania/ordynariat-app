import { flushPromises, mount } from '@vue/test-utils'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { QBanner, QBtn, QCard, QIcon, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { OFFLINE_STORAGE_KEY, useOfflineStore } from '@/stores/offline'
import ContactView from '../ContactView.vue'

// Stan reaktywny: test może zmienić sesję albo pielgrzymkę, a widok zareaguje jak w aplikacji.
const { repos, sessionState, pilgrimageState } = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return {
    repos: { people: { list: vi.fn() } },
    sessionState: reactive({ isAuthenticated: false }),
    pilgrimageState: reactive({ id: 'p1' }),
  }
})

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({
    get isAuthenticated() {
      return sessionState.isAuthenticated
    },
    loadRepos: async () => repos,
  }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({
    get active() {
      return { id: pilgrimageState.id }
    },
  }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

/** Zamontowane widoki - odmontowujemy po teście, żeby stare watchery nie pobierały danych. */
const mounted: Array<{ exists: () => boolean; unmount: () => void }> = []

/** Migawka w localStorage zapisana przed utworzeniem store: test widzi dokładnie to, co podano. */
const seedSnapshot = (contacts: unknown[]): void => {
  localStorage.setItem(
    OFFLINE_STORAGE_KEY,
    JSON.stringify({
      songs: {},
      prayers: {},
      lastSyncAt: null,
      contacts,
      documents: [],
      personalSavedAt: null,
    }),
  )
}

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
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

describe('ContactView', () => {
  beforeEach(() => {
    sessionState.isAuthenticated = false
    pilgrimageState.id = 'p1'
    repos.people.list.mockReset()
    localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    for (const wrapper of mounted.splice(0)) {
      if (wrapper.exists()) wrapper.unmount()
    }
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

  it('błąd API z zapisanymi kontaktami pokazuje migawkę bez osobnego banera offline', async () => {
    sessionState.isAuthenticated = true
    useOfflineStore().savePilgrimageData('p1', {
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
    repos.people.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci', retryable: true } })

    const wrapper = await mountContactView()

    expect(wrapper.text()).toContain('Jan Przykładowy')
    // Jeden wskaźnik offline w całej aplikacji: NetworkStatusBar (ADR-0079 pkt 7).
    expect(wrapper.find('[data-testid="contact-offline-hint"]').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('NEGATYWNY: błąd API bez zapisanych kontaktów pokazuje błąd bez oznaczenia offline', async () => {
    sessionState.isAuthenticated = true
    repos.people.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci', retryable: true } })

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

    repos.people.list.mockResolvedValueOnce({ ok: false, error: { message: 'Brak sieci', retryable: true } })
    const offline = await mountContactView()
    expect(offline.text()).toContain('Anna Kowalska')
    expect(offline.find('[data-testid="contact-offline-hint"]').exists()).toBe(false)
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

  it('NEGATYWNY: błąd nieprzejściowy (403) nie pokazuje migawki, nawet gdy kontakty są zapisane', async () => {
    sessionState.isAuthenticated = true
    seedSnapshot([{ id: 'c1', pilgrimage: 'p1', name: 'Jan Przykładowy' }])
    expect(useOfflineStore().contactsFor('p1')).toHaveLength(1)
    repos.people.list.mockResolvedValue({
      ok: false,
      error: { kind: 'forbidden', message: 'Brak uprawnień do kontaktów.', retryable: false },
    })

    const wrapper = await mountContactView()

    expect(wrapper.text()).toContain('Brak uprawnień do kontaktów.')
    expect(wrapper.text()).not.toContain('Jan Przykładowy')
    expect(wrapper.find('[data-testid="contact-offline-hint"]').exists()).toBe(false)
  })

  it('NEGATYWNY: migawka innej pielgrzymki nie jest pokazywana przy błędzie sieci', async () => {
    sessionState.isAuthenticated = true
    seedSnapshot([{ id: 'c9', pilgrimage: 'p2', name: 'Osoba z innej pielgrzymki' }])
    expect(useOfflineStore().contactsFor('p2')).toHaveLength(1)
    repos.people.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci', retryable: true } })

    const wrapper = await mountContactView()

    expect(wrapper.text()).not.toContain('Osoba z innej pielgrzymki')
    expect(wrapper.find('[data-testid="contact-offline-hint"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Brak sieci')
  })

  it('udany odczyt zastępuje migawkę poprzedniej pielgrzymki (dane osobowe nie gromadzą się)', async () => {
    sessionState.isAuthenticated = true
    seedSnapshot([{ id: 'c9', pilgrimage: 'p2', name: 'Osoba z innej pielgrzymki' }])
    repos.people.list.mockResolvedValue({
      ok: true,
      data: [{ id: 'c1', pilgrimage: 'p1', name: 'Jan Przykładowy', phone: '+48 000 000 001' }],
    })

    await mountContactView()

    expect(useOfflineStore().contactsFor('p2')).toEqual([])
    expect(
      useOfflineStore()
        .contactsFor('p1')
        .map((p) => p.id),
    ).toEqual(['c1'])
  })

  it('NEGATYWNY: odpowiedź poprzedniej pielgrzymki nie nadpisuje listy po przełączeniu', async () => {
    sessionState.isAuthenticated = true
    let resolveFirst!: (value: unknown) => void
    repos.people.list.mockImplementation((id: string) =>
      id === 'p1'
        ? new Promise((resolve) => {
            resolveFirst = resolve
          })
        : Promise.resolve({ ok: true, data: [{ id: 'c2', pilgrimage: 'p2', name: 'Kontakt drugiej' }] }),
    )

    const wrapper = await mountContactView()
    pilgrimageState.id = 'p2'
    await flushPromises()
    resolveFirst({ ok: true, data: [{ id: 'c1', pilgrimage: 'p1', name: 'Kontakt pierwszej' }] })
    await flushPromises()

    expect(wrapper.text()).toContain('Kontakt drugiej')
    expect(wrapper.text()).not.toContain('Kontakt pierwszej')
    expect(useOfflineStore().contactsFor('p1')).toEqual([])
    expect(
      useOfflineStore()
        .contactsFor('p2')
        .map((p) => p.id),
    ).toEqual(['c2'])
  })
})

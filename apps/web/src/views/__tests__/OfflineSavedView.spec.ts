import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QIcon, QItem, QItemLabel, QItemSection, QList, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useOfflineStore } from '@/stores/offline'
import OfflineSavedView from '../OfflineSavedView.vue'

const okList = (data: unknown[] = []) => ({ ok: true as const, data })

const { repos, sessionState, pilgrimageState } = vi.hoisted(() => ({
  repos: {
    planDays: { list: vi.fn() },
    events: { list: vi.fn() },
    mapPoints: { list: vi.fn() },
    news: { list: vi.fn() },
    people: { list: vi.fn() },
    documents: { list: vi.fn() },
  },
  sessionState: {
    isAuthenticated: true,
    loadRepos: async () => repos,
  },
  pilgrimageState: {
    active: { id: 'pil-1' } as { id: string } | null,
    activeId: 'pil-1',
  },
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => pilgrimageState,
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({
    get isAuthenticated() {
      return sessionState.isAuthenticated
    },
    loadRepos: sessionState.loadRepos,
  }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

let pinia: ReturnType<typeof createPinia>

async function mountSavedView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/zapisane-offline', name: 'zapisane-offline', component: OfflineSavedView },
      { path: '/spiewnik/:slug', name: 'utwor', component: { template: '<div />' } },
      { path: '/modlitwy/:slug', name: 'modlitwa', component: { template: '<div />' } },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push('/zapisane-offline')
  await router.isReady()

  const wrapper = mount(OfflineSavedView, {
    global: {
      plugins: [Quasar, i18n, router, pinia],
      components: { QBanner, QBtn, QIcon, QItem, QItemLabel, QItemSection, QList, QPage: QPageStub },
    },
  })
  await flushPromises()
  return wrapper
}

const testSong = {
  id: 'song-1',
  pilgrimage: 'pil-1',
  slug: 'testowa-piesn',
  title: 'Testowa pieśń',
  category: 'Pieśń',
  lines: [{ text: 'Linia', chords: 'D' }],
  isPublished: true,
}

const testPrayer = {
  id: 'prayer-1',
  pilgrimage: 'pil-1',
  slug: 'ojcze-nasz',
  title: 'Ojcze nasz',
  category: 'Podstawowe',
  body: 'Ojcze nasz, któryś jest w niebie',
  isPublished: true,
}

describe('OfflineSavedView', () => {
  beforeEach(() => {
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    for (const repo of Object.values(repos)) repo.list.mockReset()
    for (const repo of Object.values(repos)) repo.list.mockResolvedValue(okList())
  })

  it('renderuje przypięte elementy z linkami i nie woła sieci przy montowaniu', async () => {
    const offline = useOfflineStore()
    offline.pinSong(testSong)
    offline.pinPrayer(testPrayer)

    const wrapper = await mountSavedView()

    expect(wrapper.text()).toContain('Testowa pieśń')
    expect(wrapper.text()).toContain('Ojcze nasz')
    expect(wrapper.find('a[href="/spiewnik/testowa-piesn"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/modlitwy/ojcze-nasz"]').exists()).toBe(true)
    for (const repo of Object.values(repos)) expect(repo.list).not.toHaveBeenCalled()
  })

  it('pokazuje pusty stan, gdy nic nie przypięto', async () => {
    const wrapper = await mountSavedView()

    expect(wrapper.text()).toContain('Brak zapisanych elementów')
  })

  it('usuwa pieśń z zapisanych', async () => {
    const offline = useOfflineStore()
    offline.pinSong(testSong)
    const wrapper = await mountSavedView()

    await wrapper.get('[data-testid="offline-remove-song"]').trigger('click')

    expect(offline.isSongPinned('testowa-piesn')).toBe(false)
    expect(wrapper.text()).toContain('Brak zapisanych elementów')
  })

  it('zapis danych pielgrzymki woła repozytoria i ustawia znacznik czasu', async () => {
    const wrapper = await mountSavedView()

    await wrapper.get('[data-testid="offline-sync-all"]').trigger('click')
    await flushPromises()

    expect(repos.planDays.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.events.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.mapPoints.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.news.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.documents.list).toHaveBeenCalledWith('pil-1', { fresh: true })
    expect(repos.people.list).toHaveBeenCalledWith('pil-1')
    const offline = useOfflineStore()
    expect(offline.lastSyncAt).not.toBeNull()
    expect(wrapper.find('[data-testid="offline-sync-status"]').exists()).toBe(true)
  })

  it('zapis danych pielgrzymki utrwala kontakty i dokumenty w migawce', async () => {
    repos.people.list.mockResolvedValue(okList([{ id: 'c1', pilgrimage: 'pil-1', name: 'Jan Przykładowy' }]))
    repos.documents.list.mockResolvedValue(
      okList([
        {
          id: 'd1',
          pilgrimage: 'pil-1',
          name: 'Regulamin',
          fileUrl: 'https://example.com/regulamin.pdf',
          isPublished: true,
        },
        { id: 'd2', pilgrimage: 'pil-1', name: 'Szkic', isPublished: false },
      ]),
    )
    const wrapper = await mountSavedView()

    await wrapper.get('[data-testid="offline-sync-all"]').trigger('click')
    await flushPromises()

    const offline = useOfflineStore()
    expect(offline.contacts.map((person) => person.name)).toEqual(['Jan Przykładowy'])
    // Szkice nie trafiają do migawki - widok pokazuje wyłącznie opublikowane.
    expect(offline.documents.map((doc) => doc.name)).toEqual(['Regulamin'])
    expect(offline.personalSavedAt).not.toBeNull()
  })

  it('NEGATYWNY: pełny błąd sieci nie ustawia znacznika czasu', async () => {
    for (const repo of Object.values(repos)) {
      repo.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci' } })
    }
    const wrapper = await mountSavedView()

    await wrapper.get('[data-testid="offline-sync-all"]').trigger('click')
    await flushPromises()

    expect(useOfflineStore().lastSyncAt).toBeNull()
    expect(wrapper.find('[data-testid="offline-sync-status"]').exists()).toBe(false)
  })

  it('nie renderuje zduplikowanego nagłówka <h1> i ukrywa przycisk synchronizacji przed gościem', async () => {
    sessionState.isAuthenticated = false
    const wrapper = await mountSavedView()

    expect(wrapper.findAll('h1')).toHaveLength(0)
    expect(wrapper.find('[data-testid="offline-sync-all"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="offline-login-cta"]').exists()).toBe(true)
    sessionState.isAuthenticated = true
  })

  it('syncAll działa także z pilgrimage.activeId gdy active nie zostało jeszcze wczytane', async () => {
    pilgrimageState.active = null
    pilgrimageState.activeId = 'pil-fallback'
    const wrapper = await mountSavedView()

    await wrapper.get('[data-testid="offline-sync-all"]').trigger('click')
    await flushPromises()

    expect(repos.planDays.list).toHaveBeenCalledWith('pil-fallback', { fresh: true })
    expect(useOfflineStore().lastSyncAt).not.toBeNull()
    pilgrimageState.active = { id: 'pil-1' }
    pilgrimageState.activeId = 'pil-1'
  })
})

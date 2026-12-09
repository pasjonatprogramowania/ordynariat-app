import { flushPromises, mount } from '@vue/test-utils'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { QBtn, QCard, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useLibraryStore } from '@/stores/library'
import { useOfflineStore } from '@/stores/offline'
import PrayerView from '../PrayerView.vue'

const { prayer, repos } = vi.hoisted(() => ({
  prayer: {
    id: 'prayer-1',
    pilgrimage: 'pil-1',
    slug: 'ojcze-nasz',
    title: 'Ojcze nasz',
    category: 'Podstawowe',
    body: 'Ojcze nasz, któryś jest w niebie',
    isPublished: true,
  },
  repos: {
    songs: { bySlug: vi.fn() },
    prayers: { bySlug: vi.fn() },
  },
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ isAuthenticated: false, loadRepos: async () => repos }),
}))

vi.mock('@/stores/favorites', () => ({
  useFavoritesStore: () => ({ isFavorite: () => false, toggle: vi.fn() }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

async function mountPrayerView(slug = prayer.slug, setup?: () => void) {
  const pinia = createPinia()
  setActivePinia(pinia)
  setup?.()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/modlitwy', name: 'modlitwy', component: { template: '<div />' } },
      { path: '/modlitwy/:slug', name: 'modlitwa', component: PrayerView },
    ],
  })
  await router.push(`/modlitwy/${slug}`)
  await router.isReady()

  const wrapper = mount(PrayerView, {
    global: {
      plugins: [Quasar, i18n, router, pinia],
      components: { QBtn, QCard, QPage: QPageStub },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('PrayerView', () => {
  beforeEach(() => {
    localStorage.clear()
    repos.prayers.bySlug.mockReset()
    repos.prayers.bySlug.mockResolvedValue({ ok: true, data: prayer })
  })

  it('wczytuje modlitwę po slug z repozytorium', async () => {
    const { wrapper } = await mountPrayerView()

    expect(repos.prayers.bySlug).toHaveBeenCalledWith('pil-1', prayer.slug)
    expect(wrapper.text()).toContain('Ojcze nasz')
    expect(wrapper.text()).toContain('Ojcze nasz, któryś jest w niebie')
  })

  it('udane wczytanie zapisuje modlitwę w migawce bez żadnego przycisku', async () => {
    const { wrapper } = await mountPrayerView()

    expect(useOfflineStore().isPrayerPinned('pil-1', prayer.slug)).toBe(true)
    expect(wrapper.find('[data-testid="prayer-offline-toggle"]').exists()).toBe(false)
  })

  it('offline: nie pokazuje modlitwy zapisanej dla innej pielgrzymki', async () => {
    repos.prayers.bySlug.mockResolvedValue({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const { wrapper } = await mountPrayerView(prayer.slug, () => {
      useOfflineStore().pinPrayer({ ...prayer, pilgrimage: 'pil-2' })
    })

    expect(wrapper.text()).not.toContain('Ojcze nasz')
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
  })

  it('offline: pokazuje zapisaną modlitwę, gdy API zawiedzie', async () => {
    const first = await mountPrayerView()
    useOfflineStore().pinPrayer(prayer)
    first.wrapper.unmount()

    repos.prayers.bySlug.mockResolvedValue({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const { wrapper } = await mountPrayerView()

    expect(wrapper.text()).toContain('Ojcze nasz')
    expect(wrapper.findComponent(EmptyState).exists()).toBe(false)
  })

  it('pokazuje pusty stan, gdy API nie zna slugu', async () => {
    repos.prayers.bySlug.mockResolvedValue({
      ok: false,
      error: { kind: 'server', message: 'Nie znaleziono modlitwy.', status: 404, retryable: false },
    })

    const { wrapper } = await mountPrayerView('nie-ma-takiej')

    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Nie znaleziono modlitwy')
  })

  it('renderuje treść w czytelnych sekcjach po trzy zdania', async () => {
    repos.prayers.bySlug.mockResolvedValue({
      ok: true,
      data: {
        ...prayer,
        body: 'Pierwsze zdanie. Drugie zdanie. Trzecie zdanie. Czwarte zdanie. Piąte zdanie.',
      },
    })

    const { wrapper } = await mountPrayerView()
    const sections = wrapper.findAll('.prayer-section')

    expect(sections).toHaveLength(2)
    expect(sections[0]?.text()).toBe('Pierwsze zdanie. Drugie zdanie. Trzecie zdanie.')
    expect(sections[1]?.text()).toBe('Czwarte zdanie. Piąte zdanie.')
  })

  it('po zmianie slugu w trasie pobiera nową modlitwę', async () => {
    const { wrapper, router } = await mountPrayerView()
    repos.prayers.bySlug.mockResolvedValue({
      ok: true,
      data: { ...prayer, id: 'prayer-2', slug: 'aniol-panski', title: 'Anioł Pański' },
    })

    await router.push('/modlitwy/aniol-panski')
    await flushPromises()

    expect(repos.prayers.bySlug).toHaveBeenLastCalledWith('pil-1', 'aniol-panski')
    expect(wrapper.text()).toContain('Anioł Pański')
  })

  it('offline: pokazuje modlitwę wczytaną wcześniej na liście bez przypinania offline', async () => {
    repos.prayers.bySlug.mockResolvedValue({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const { wrapper } = await mountPrayerView(prayer.slug, () => {
      useLibraryStore().prayers.items = [prayer]
    })

    expect(wrapper.text()).toContain('Ojcze nasz')
    expect(wrapper.findComponent(EmptyState).exists()).toBe(false)
  })

  it('NEGATYWNY: offline nie pokazuje modlitwy z listy innej pielgrzymki', async () => {
    repos.prayers.bySlug.mockResolvedValue({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const { wrapper } = await mountPrayerView(prayer.slug, () => {
      useLibraryStore().prayers.items = [{ ...prayer, pilgrimage: 'pil-2' }]
    })

    expect(wrapper.text()).not.toContain('Ojcze nasz')
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
  })
})

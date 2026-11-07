import { flushPromises, mount } from '@vue/test-utils'
import {
  QBadge,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QInput,
  QSelect,
  QTable,
  QTd,
  QToggle,
  QTooltip,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SongsView from '../SongsView.vue'

const { sessionState, contextState, repos } = vi.hoisted(() => ({
  sessionState: { repos: null as unknown },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    songs: { page: vi.fn(), categories: vi.fn(), update: vi.fn(), remove: vi.fn() },
  },
}))

sessionState.repos = repos

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

const song = (id: string, title: string) => ({
  id,
  pilgrimage: 'p1',
  slug: id,
  title,
  category: 'Maryjne',
  lines: [{ text: 'la la', chords: '' }],
  isPublished: true,
})

async function mountSongs() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/piesni', name: 'admin-songs', component: SongsView }],
  })
  await router.push('/piesni')
  await router.isReady()
  const wrapper = mount(SongsView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBadge,
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QIcon,
        QInput,
        QSelect,
        QTable,
        QTd,
        QToggle,
        QTooltip,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('SongsView - serwerowa paginacja', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.songs.page.mockReset()
    repos.songs.categories.mockReset()
    contextState.syncFromRoute.mockClear()
    contextState.load.mockClear()
    repos.songs.categories.mockResolvedValue({ ok: true, data: ['Maryjne'] })
    repos.songs.page.mockImplementation(
      async (_id: string, options: { page: number; perPage: number; search?: string }) => ({
        ok: true,
        data: {
          items: [options.search ? song('s2600', 'Barka daleko') : song('s1', 'Barka')],
          page: options.page,
          perPage: options.perPage,
          totalItems: 2607,
          totalPages: 53,
        },
      }),
    )
  })

  it('pobiera pierwszą stronę z licznikiem wszystkich rekordów', async () => {
    await mountSongs()

    expect(repos.songs.page).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ page: 1, perPage: expect.any(Number) }),
    )
  })

  it('zmiana strony i sortowania idzie do serwera', async () => {
    const wrapper = await mountSongs()

    wrapper.findComponent(QTable).vm.$emit('request', {
      pagination: { page: 2, rowsPerPage: 25, sortBy: 'title', descending: false },
    })
    await flushPromises()

    expect(repos.songs.page).toHaveBeenLastCalledWith(
      'p1',
      expect.objectContaining({ page: 2, perPage: 25, sort: 'title' }),
    )
  })

  it('tabela nie jest w trybie grid na desktopie (karty tylko na mobile)', async () => {
    const wrapper = await mountSongs()

    expect(wrapper.findComponent(QTable).props('grid')).toBe(false)
  })

  it('szukanie idzie do serwera i pokazuje rekord spoza pierwszej strony', async () => {
    const wrapper = await mountSongs()

    await wrapper.get('input[data-testid="admin-songs-search"]').setValue('Barka daleko')
    await new Promise((resolve) => setTimeout(resolve, 350))
    await flushPromises()

    expect(repos.songs.page).toHaveBeenLastCalledWith(
      'p1',
      expect.objectContaining({ page: 1, search: 'Barka daleko' }),
    )
    expect(wrapper.text()).toContain('Barka daleko')
  })
})

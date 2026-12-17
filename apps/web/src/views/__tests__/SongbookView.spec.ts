import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QChip,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QSpinnerDots,
  Quasar,
} from 'quasar'
import { createPinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paginated, Result, Song } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import i18n from '@/i18n'
import SongbookView from '../SongbookView.vue'

/** Styl globalny żyje poza projektem web - ścieżka zależy od katalogu uruchomienia. */
const surfacesCssPath = [
  resolve(process.cwd(), 'packages/ui/src/styles/quasar-surfaces.css'),
  resolve(process.cwd(), '../../packages/ui/src/styles/quasar-surfaces.css'),
].find((path) => existsSync(path))

const { repos } = vi.hoisted(() => ({
  repos: {
    songs: { page: vi.fn(), categories: vi.fn() },
    prayers: { page: vi.fn(), categories: vi.fn() },
  },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ loadRepos: async () => repos }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

const songs: Song[] = [
  {
    id: 'song-1',
    pilgrimage: 'pil-1',
    slug: 'rozaniec',
    title: 'Różaniec',
    category: 'Maryjne',
    tags: ['Tradycyjne'],
    lines: [{ text: 'Zdrowaś Maryjo, łaski pełna', chords: '' }],
    isPublished: true,
  },
  {
    id: 'song-2',
    pilgrimage: 'pil-1',
    slug: 'barka',
    title: 'Barka',
    category: 'Maryjne',
    tags: ['Eucharystyczne'],
    lines: [{ text: 'Pan kiedyś stanął nad brzegiem', chords: 'G' }],
    isPublished: true,
  },
]

const page = (items: Song[], pageNumber: number, totalPages: number): Result<Paginated<Song>> => ({
  ok: true,
  data: { items, page: pageNumber, perPage: 30, totalItems: totalPages * 50, totalPages },
})

const resetSpy = vi.fn()
const InfiniteScrollStub = defineComponent({
  name: 'QInfiniteScroll',
  props: { disable: { type: Boolean, default: false } },
  emits: ['load'],
  setup(_props, { slots, expose }) {
    expose({ reset: resetSpy })
    return () => h('div', { 'data-testid': 'infinite-scroll' }, [slots.default?.()])
  },
})

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

async function mountSongbook() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/spiewnik', name: 'spiewnik', component: { template: '<div />' } },
      { path: '/spiewnik/:slug', name: 'utwor', component: { template: '<div />' } },
    ],
  })
  await router.push('/spiewnik')
  await router.isReady()

  return mount(SongbookView, {
    global: {
      plugins: [Quasar, i18n, router, createPinia()],
      components: {
        QBanner,
        QBtn,
        QChip,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QSpinnerDots,
      },
      stubs: { QPage: QPageStub, QInfiniteScroll: InfiniteScrollStub },
    },
  })
}

describe('SongbookView', () => {
  beforeEach(() => {
    resetSpy.mockClear()
    repos.songs.page.mockReset()
    repos.songs.page.mockResolvedValue(page(songs, 1, 1))
    repos.songs.categories.mockReset()
    repos.songs.categories.mockResolvedValue({ ok: true, data: ['Inne', 'Maryjne'] })
  })

  it('wczytuje pierwszą stronę przez paged store, a nie cały śpiewnik', async () => {
    const wrapper = await mountSongbook()
    await flushPromises()

    expect(repos.songs.page).toHaveBeenCalledWith('pil-1', { page: 1, perPage: 30 })
    expect(wrapper.findAllComponents(QItem)).toHaveLength(2)
  })

  it('po 300 ms wysyła frazę do serwera i resetuje listę', async () => {
    const wrapper = await mountSongbook()
    await flushPromises()
    resetSpy.mockClear()

    repos.songs.page.mockResolvedValueOnce(page([songs[1]!], 1, 1))

    await wrapper.get('input').setValue('barka')
    await new Promise((resolve) => setTimeout(resolve, 350))
    await flushPromises()

    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', {
      page: 1,
      perPage: 30,
      search: 'barka',
    })
    expect(resetSpy).toHaveBeenCalled()
    expect(wrapper.findAllComponents(QItem)).toHaveLength(1)
    expect(wrapper.text()).toContain('Barka')
  })

  it('doładowanie dopisuje kolejną stronę i zatrzymuje się na końcu', async () => {
    repos.songs.page.mockReset()
    repos.songs.page
      .mockResolvedValueOnce(page([songs[0]!], 1, 2))
      .mockResolvedValueOnce(page([songs[1]!], 2, 2))

    const wrapper = await mountSongbook()
    await flushPromises()

    expect(wrapper.findAllComponents(QItem)).toHaveLength(1)

    const done = vi.fn()
    wrapper.findComponent(InfiniteScrollStub).vm.$emit('load', 1, done)
    await flushPromises()

    expect(repos.songs.page).toHaveBeenLastCalledWith('pil-1', { page: 2, perPage: 30 })
    expect(wrapper.findAllComponents(QItem)).toHaveLength(2)
    expect(wrapper.text()).toContain('Barka')
    expect(done).toHaveBeenCalledWith(true)
  })

  it('pokazuje pusty stan dopiero po zakończeniu wczytywania', async () => {
    repos.songs.page.mockReset()
    repos.songs.page.mockResolvedValue(page([], 1, 0))

    const wrapper = await mountSongbook()

    expect(wrapper.findComponent(EmptyState).exists()).toBe(false)

    await flushPromises()

    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Nie znaleziono pieśni')
  })

  it('pokazuje pierwsze akordy w notacji znormalizowanej, pomijając nieparsowalne', async () => {
    const withChords: Song = {
      ...songs[0]!,
      lines: [{ text: 'Linia', chords: 'h e G4-3' }],
    }
    repos.songs.page.mockReset()
    repos.songs.page.mockResolvedValue(page([withChords], 1, 1))

    const wrapper = await mountSongbook()
    await flushPromises()

    expect(wrapper.text()).toContain('Bm Em')
    expect(wrapper.text()).not.toContain('G4-3')
  })

  it('X czyszczenia w wyszukiwarce jest mniejszy, a cel dotykowy zostaje 44×44 (issue #573)', async () => {
    const wrapper = await mountSongbook()
    await flushPromises()
    await wrapper.get('input').setValue('barka')
    await flushPromises()

    expect(wrapper.find('.utd-search-field').exists()).toBe(true)
    expect(wrapper.find('.utd-search-field .q-field__focusable-action').exists()).toBe(true)

    const css = readFileSync(surfacesCssPath ?? '', 'utf8')
    // Ikona 16 px zamiast 24 px, ale 44×44 px obszaru dotyku zostaje (AGENTS § 14).
    expect(css).toMatch(
      /\.utd-search-field\s+\.q-field__focusable-action\s*\{[^}]*font-size:\s*var\(--fs-md\)/,
    )
    expect(css).toMatch(
      /\.q-field:not\(\.q-field--dense\)\s+\.q-field__focusable-action\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    )
  })
})

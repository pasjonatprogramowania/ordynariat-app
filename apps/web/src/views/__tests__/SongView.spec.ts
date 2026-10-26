import { mount } from '@vue/test-utils'
import { CHORD_DICTIONARY } from '@ordynariat/shared'
import ChordDiagram from '@ordynariat/ui/ChordDiagram.vue'
import { QBtn, QCard, QChip, QItem, QItemLabel, QItemSection, QList, Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SongView from '../SongView.vue'

/** QPage renderuje się tylko wewnątrz QLayout, którego widok nie ma - atrapa z slotem. */
const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

const { song } = vi.hoisted(() => ({
  song: {
    id: 'song-1',
    pilgrimage: 'pil-1',
    slug: 'testowa-piesn',
    title: 'Testowa pieśń',
    category: 'Pieśń',
    lines: [
      { text: 'Pierwsza linia', chords: 'D' },
      { text: 'Druga linia', chords: 'F#' },
    ],
    isPublished: true,
  },
}))

vi.mock('@/stores/library', () => ({
  useLibraryStore: () => ({
    songBySlug: (slug: string) => (slug === song.slug ? song : null),
  }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ isAuthenticated: false }),
}))

vi.mock('@/stores/favorites', () => ({
  useFavoritesStore: () => ({ isFavorite: () => false, toggle: vi.fn() }),
}))

async function mountSongView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/spiewnik', name: 'spiewnik', component: { template: '<div />' } },
      { path: '/spiewnik/:slug', name: 'utwor', component: SongView },
    ],
  })
  await router.push(`/spiewnik/${song.slug}`)
  await router.isReady()

  return mount(SongView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBtn,
        QCard,
        QChip,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QPage: QPageStub,
      },
    },
  })
}

describe('SongView', () => {
  it('renderuje diagram SVG dla znanego chwytu', async () => {
    const wrapper = await mountSongView()

    expect(wrapper.find('svg').exists()).toBe(true)
  })

  it('renderuje chip jako fallback dla nieznanego chwytu', async () => {
    const wrapper = await mountSongView()

    const fallback = wrapper.findAll('.q-chip').find((chip) => chip.text() === 'F#')
    expect(fallback).toBeDefined()
  })

  it('przekazuje fingers i barres do diagramu, bez propa shape', async () => {
    const wrapper = await mountSongView()

    const diagram = wrapper.findAllComponents(ChordDiagram).find((c) => c.props('chord') === 'D')

    expect(diagram).toBeDefined()
    expect(diagram?.props('fingers')).toEqual(CHORD_DICTIONARY.D?.fingers)
    expect(diagram?.props('barres')).toEqual(CHORD_DICTIONARY.D?.barres)
    expect(diagram?.attributes('shape')).toBeUndefined()
  })
})

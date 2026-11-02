import { flushPromises, mount } from '@vue/test-utils'
import { CHORD_DICTIONARY } from '@ordynariat/shared'
import ChordDiagram from '@ordynariat/ui/ChordDiagram.vue'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import {
  QBtn,
  QCard,
  QChip,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SongView from '../SongView.vue'

const { song, repos } = vi.hoisted(() => ({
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
  repos: {
    songs: { bySlug: vi.fn() },
    prayers: { bySlug: vi.fn() },
    feedback: { create: vi.fn() },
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

async function mountSongView(slug = song.slug) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/spiewnik', name: 'spiewnik', component: { template: '<div />' } },
      { path: '/spiewnik/:slug', name: 'utwor', component: SongView },
    ],
  })
  await router.push(`/spiewnik/${slug}`)
  await router.isReady()

  const wrapper = mount(SongView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBtn,
        QCard,
        QChip,
        QDialog,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QPage: QPageStub,
      },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

const byTestId = (id: string): HTMLElement | null => document.body.querySelector(`[data-testid="${id}"]`)

describe('SongView', () => {
  beforeEach(() => {
    repos.songs.bySlug.mockReset()
    repos.songs.bySlug.mockResolvedValue({ ok: true, data: song })
    repos.feedback.create.mockReset()
    repos.feedback.create.mockResolvedValue(undefined)
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('wczytuje pieśń po slug z repozytorium', async () => {
    const { wrapper } = await mountSongView()

    expect(repos.songs.bySlug).toHaveBeenCalledWith('pil-1', song.slug)
    expect(wrapper.text()).toContain('Testowa pieśń')
  })

  it('dzieli tekst na zwrotki i renderuje akordy po prawej stronie wersu', async () => {
    repos.songs.bySlug.mockResolvedValue({
      ok: true,
      data: {
        ...song,
        lines: [
          { text: 'Pierwsza linia', chords: 'h' },
          { text: 'Druga linia', chords: '' },
          { text: '', chords: '' },
          { text: 'Trzecia linia', chords: 'e' },
        ],
      },
    })

    const { wrapper } = await mountSongView()

    expect(wrapper.findAll('.utd-stanza')).toHaveLength(2)
    expect(wrapper.findAll('.utd-line')).toHaveLength(3)
    expect(wrapper.get('.utd-chords').text()).toBe('Bm')
    expect(wrapper.text()).toContain('Trzecia linia')

    const cells = wrapper.get('.utd-line').element.children
    expect(cells).toHaveLength(2)
    expect(cells[0]?.classList.contains('utd-lyrics')).toBe(true)
    expect(cells[1]?.classList.contains('utd-chords')).toBe(true)
    expect(cells[1]?.tagName).toBe('BUTTON')
  })

  it('po kliknięciu akordu zmienia tonację D -> E -> C -> D', async () => {
    const { wrapper } = await mountSongView()

    const firstChordCell = () => wrapper.findAll('.utd-chords')[0]
    expect(firstChordCell()?.text()).toBe('D')

    await firstChordCell()?.trigger('click')
    expect(firstChordCell()?.text()).toBe('E')

    await firstChordCell()?.trigger('click')
    expect(firstChordCell()?.text()).toBe('C')

    await firstChordCell()?.trigger('click')
    expect(firstChordCell()?.text()).toBe('D')
  })

  it('renderuje diagram SVG dla znanego chwytu', async () => {
    const { wrapper } = await mountSongView()

    expect(wrapper.find('svg').exists()).toBe(true)
  })

  it('przełącza instrument wszystkich diagramów jednym kliknięciem', async () => {
    const { wrapper } = await mountSongView()

    const instruments = () =>
      wrapper.findAllComponents(ChordDiagram).map((diagram) => diagram.props('instrument'))

    expect(instruments()).toEqual(['guitar', 'guitar'])

    const diagrams = wrapper.findAllComponents(ChordDiagram)
    await diagrams[0]?.get('[role="button"]').trigger('click')
    await flushPromises()

    expect(instruments()).toEqual(['ukulele', 'ukulele'])

    await wrapper.findAllComponents(ChordDiagram)[1]?.get('[role="button"]').trigger('click')
    await flushPromises()

    expect(instruments()).toEqual(['guitar', 'guitar'])
  })

  it('wymaga treści raportu i wysyła ją do repozytorium feedback', async () => {
    const { wrapper } = await mountSongView()

    await wrapper.get('[data-testid="song-report-open"]').trigger('click')
    await flushPromises()

    const textarea = byTestId('song-report-message') as HTMLTextAreaElement | null
    expect(textarea).toBeDefined()

    const submit = byTestId('song-report-submit')
    expect(submit?.hasAttribute('disabled')).toBe(true)

    if (textarea) {
      textarea.value = 'W drugiej zwrotce brakuje akordu.'
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await flushPromises()

    expect(submit?.hasAttribute('disabled')).toBe(false)

    submit?.click()
    await flushPromises()

    expect(repos.feedback.create).toHaveBeenCalledWith({
      source: 'song_report',
      category: 'song_report',
      message: 'W drugiej zwrotce brakuje akordu.',
      songSlug: song.slug,
      songTitle: song.title,
    })

    await wrapper.get('[data-testid="song-report-open"]').trigger('click')
    await flushPromises()
    expect((byTestId('song-report-message') as HTMLTextAreaElement | null)?.value).toBe('')
  })

  it('renderuje chip jako fallback dla nieznanego chwytu', async () => {
    repos.songs.bySlug.mockResolvedValue({
      ok: true,
      data: { ...song, lines: [{ text: 'Linia', chords: 'Hm7' }] },
    })

    const { wrapper } = await mountSongView()

    const fallback = wrapper.findAll('.q-chip').find((chip) => chip.text() === 'Bm7')
    expect(fallback).toBeDefined()
  })

  it('przekazuje fingers i barres do diagramu, bez propa shape', async () => {
    const { wrapper } = await mountSongView()

    const diagram = wrapper.findAllComponents(ChordDiagram).find((c) => c.props('chord') === 'D')

    expect(diagram).toBeDefined()
    expect(diagram?.props('fingers')).toEqual(CHORD_DICTIONARY.D?.fingers)
    expect(diagram?.props('barres')).toEqual(CHORD_DICTIONARY.D?.barres)
    expect(diagram?.attributes('shape')).toBeUndefined()
  })

  it('bez zapisanego nagrania prowadzi do wyszukiwania YouTube', async () => {
    const { wrapper } = await mountSongView()

    const expected = `https://www.youtube.com/results?search_query=${encodeURIComponent(
      `${song.title} pieśń`,
    )}`
    const link = wrapper.get(`a[href="${expected}"]`)

    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(link.text()).toContain('Szukaj na YouTube')
  })

  it('ze zapisanym nagraniem prowadzi wprost do niego', async () => {
    repos.songs.bySlug.mockResolvedValue({
      ok: true,
      data: { ...song, youtubeUrl: 'https://www.youtube.com/watch?v=abc123' },
    })

    const { wrapper } = await mountSongView()
    const link = wrapper.get('a[href="https://www.youtube.com/watch?v=abc123"]')

    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(link.text()).toContain('Obejrzyj na YouTube')
  })

  it('pokazuje pusty stan, gdy API nie zna slugu', async () => {
    repos.songs.bySlug.mockResolvedValue({
      ok: false,
      error: { kind: 'server', message: 'Nie znaleziono pieśni.', status: 404, retryable: false },
    })

    const { wrapper } = await mountSongView('nie-ma-takiej')

    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Nie znaleziono pieśni')
  })

  it('po zmianie slugu w trasie pobiera nowy utwór', async () => {
    const { wrapper, router } = await mountSongView()
    repos.songs.bySlug.mockResolvedValue({
      ok: true,
      data: { ...song, id: 'song-2', slug: 'inna-piesn', title: 'Inna pieśń' },
    })

    await router.push('/spiewnik/inna-piesn')
    await flushPromises()

    expect(repos.songs.bySlug).toHaveBeenLastCalledWith('pil-1', 'inna-piesn')
    expect(wrapper.text()).toContain('Inna pieśń')
  })
})

import { flushPromises, mount } from '@vue/test-utils'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import NewsView from '../NewsView.vue'

const { repos } = vi.hoisted(() => ({
  repos: { news: { list: vi.fn() } },
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ loadRepos: async () => repos }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

async function mountNewsView() {
  const wrapper = mount(NewsView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QPage: QPageStub },
    },
  })
  await flushPromises()
  return wrapper
}

describe('NewsView', () => {
  beforeEach(() => {
    repos.news.list.mockReset()
  })

  it('pokazuje pusty stan, gdy pielgrzymka nie ma ogłoszeń', async () => {
    repos.news.list.mockResolvedValue({ ok: true, data: [] })

    const wrapper = await mountNewsView()

    expect(repos.news.list).toHaveBeenCalledWith('pil-1', { sort: '-published_at' })
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Brak aktualności')
  })

  it('renderuje tylko opublikowane ogłoszenia z autorem', async () => {
    repos.news.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'news-1',
          pilgrimage: 'pil-1',
          title: 'Wymarsz zgodnie z planem',
          body: 'Zbiórka grup o 09:00.',
          excerpt: 'Pamiętaj o wodzie.',
          isPublished: true,
          publishedAt: '2026-08-15',
          authorName: 'Jan Przykładowy',
          authorRole: 'Koordynator',
        },
        {
          id: 'news-2',
          pilgrimage: 'pil-1',
          title: 'Szkic do ukrycia',
          body: 'Nie powinno się pokazać.',
          isPublished: false,
        },
      ],
    })

    const wrapper = await mountNewsView()

    expect(wrapper.text()).toContain('Wymarsz zgodnie z planem')
    expect(wrapper.text()).toContain('Zbiórka grup o 09:00.')
    expect(wrapper.text()).toContain('Jan Przykładowy')
    expect(wrapper.text()).not.toContain('Szkic do ukrycia')
  })
})

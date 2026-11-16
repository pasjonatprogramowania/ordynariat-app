import { flushPromises, mount } from '@vue/test-utils'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { QBanner, QBtn, QCard, QDialog, QIcon, QImg, Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

type MutableWindow = Window & {
  cordova?: { InAppBrowser?: { open?: (url: string, target?: string) => unknown } }
}

async function mountNewsView() {
  const wrapper = mount(NewsView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QDialog, QIcon, QImg, QPage: QPageStub },
    },
  })
  await flushPromises()
  return wrapper
}

describe('NewsView', () => {
  beforeEach(() => {
    repos.news.list.mockReset()
  })

  afterEach(() => {
    delete (window as MutableWindow).cordova
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('pokazuje pusty stan, gdy pielgrzymka nie ma ogłoszeń', async () => {
    repos.news.list.mockResolvedValue({ ok: true, data: [] })

    const wrapper = await mountNewsView()

    expect(repos.news.list).toHaveBeenCalledWith('pil-1', { sort: '-published_at', fresh: true })
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Brak aktualności')
  })

  it('renderuje tylko opublikowane ogłoszenia z autorem i formatuje daty PocketBase ze spacją', async () => {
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
          publishedAt: '2026-08-12 08:00:00.000Z',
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
    expect(wrapper.text()).toContain('2026')
    expect(wrapper.text()).not.toContain('Szkic do ukrycia')
  })

  it('na Cordovie pobiera i udostępnia załącznik zamiast martwego linku download', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    const canShare = vi.fn().mockReturnValue(true)
    Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare })
    ;(window as MutableWindow).cordova = {}
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(['pdf'], { type: 'application/pdf' }),
      }),
    )

    repos.news.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'news-3',
          pilgrimage: 'pil-1',
          title: 'Ogłoszenie z plikiem',
          body: 'Załącznik PDF',
          fileUrl: 'https://example.org/info.pdf',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountNewsView()
    expect(wrapper.find('a[download]').exists()).toBe(false)
    const btn = wrapper.get('[data-testid="news-download-file"]')
    await btn.trigger('click')
    await flushPromises()

    expect(share).toHaveBeenCalledTimes(1)
  })
})

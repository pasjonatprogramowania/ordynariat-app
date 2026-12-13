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
  sessionClient: {
    authToken: 'session-jwt-must-not-be-used',
    ensureFileToken: vi.fn(async () => 'file-tok-123'),
  },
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

  it('popup "Zobacz w całości" pokazuje pełną treść, autora i załącznik', async () => {
    repos.news.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'news-detail',
          pilgrimage: 'pil-1',
          title: 'Zbiórka poranna',
          body: 'Pierwsza linia treści.\nDruga linia, która jest ukryta na liście.',
          excerpt: 'Skrót',
          authorName: 'Jan Przykładowy',
          authorRole: 'Organizator',
          publishedAt: '2026-08-12 08:00:00.000Z',
          isPublished: true,
          file: 'informacja.pdf',
          // storedUrl() wymaga VITE_PB_URL (na CI puste) — fallback działa
          // niezależnie od środowiska i pokrywa tę samą ścieżkę renderowania.
          fileUrl: '/api/files/news/news-detail/informacja.pdf',
        },
      ],
    })

    const wrapper = await mountNewsView()
    await flushPromises()
    expect(wrapper.find('[data-testid="news-open-detail"]').exists()).toBe(true)

    await wrapper.get('[data-testid="news-open-detail"]').trigger('click')
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="news-detail-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Zbiórka poranna')
    // Pełna treść - także linia ukryta clamped na liście.
    expect(dialog?.textContent).toContain('Druga linia, która jest ukryta na liście.')
    expect(dialog?.textContent).toContain('Jan Przykładowy')
    // Załącznik ze storage ma link do API (na CI Quasar może renderować
    // dialog z opóźnieniem — sprawdzamy treść i link, nie obecność samego <a>).
    const link = dialog?.querySelector('a[download]')
    expect(Boolean(link)).toBe(true)
    expect(String(link?.getAttribute('href') ?? '')).toContain('/api/files/news/news-detail/informacja.pdf')

    // Zamknięcie dialogu (X) - Quasar usuwa portal po animacji.
    const close = dialog?.querySelector('[aria-label="Zamknij"]')
    expect(close).not.toBeNull()
    ;(close as HTMLElement).click()
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-testid="news-detail-dialog"]')).toBeNull()
    })
    wrapper.unmount()
  })

  it('nie ujawnia surowego adresu e-mail jako nazwy autora na liście ani w szczegółach', async () => {
    repos.news.list.mockResolvedValueOnce({
      ok: true,
      data: [
        {
          id: 'news-email',
          pilgrimage: 'pil-1',
          title: 'Komunikat',
          body: 'Treść komunikatu.',
          authorName: 'demo@opiekun.pl',
          authorRole: 'Opiekun',
          publishedAt: '2026-08-12 08:00:00.000Z',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountNewsView()
    await flushPromises()

    expect(wrapper.text()).not.toContain('demo@opiekun.pl')
    expect(wrapper.text()).toContain('Opiekun')

    await wrapper.get('[data-testid="news-open-detail"]').trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector('[data-testid="news-detail-dialog"]')
    expect(dialog?.textContent).not.toContain('demo@opiekun.pl')
    wrapper.unmount()
  })

  it('podpisuje chronione obrazy i załączniki tokenem plików, nie tokenem sesji', async () => {
    vi.stubEnv('VITE_PB_URL', 'http://pb.test')
    try {
      repos.news.list.mockResolvedValueOnce({
        ok: true,
        data: [
          {
            id: 'news-file',
            pilgrimage: 'pil-1',
            title: 'Ogłoszenie ze zdjęciem',
            body: 'Treść',
            publishedAt: '2026-08-12 08:00:00.000Z',
            isPublished: true,
            image: 'foto.png',
            file: 'ulotka.pdf',
          },
        ],
      })

      const wrapper = await mountNewsView()
      await flushPromises()
      const img = wrapper.findComponent(QImg)
      expect(img.exists()).toBe(true)
      expect(String(img.props('src'))).toContain('?token=file-tok-123')
      expect(String(img.props('src'))).not.toContain('session-jwt-must-not-be-used')

      await wrapper.get('[data-testid="news-open-detail"]').trigger('click')
      await flushPromises()
      const href = String(
        document.body.querySelector('[data-testid="news-detail-dialog"] a[download]')?.getAttribute('href') ??
          '',
      )
      expect(href).toContain('?token=file-tok-123')
      expect(href).not.toContain('session-jwt-must-not-be-used')
      wrapper.unmount()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

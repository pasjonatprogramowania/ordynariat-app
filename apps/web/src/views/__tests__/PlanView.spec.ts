import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QIcon, QImg, QItem, QItemLabel, QItemSection, QList, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import PlanView from '../PlanView.vue'

interface MockDay {
  id: string
  pilgrimage: string
  dayNumber: number
  date: string
  route?: string
  isPublished: boolean
}

interface MockEvent {
  id: string
  day: string
  slug: string
  title: string
  startsAt: string
  placeName?: string
  image?: string
}

const harness = vi.hoisted(() => {
  const loadLibrary = vi.fn()
  const loadPilgrimage = vi.fn()
  const ensureFileToken = vi.fn(async () => 'file-tok-123')
  return {
    loadLibrary,
    loadPilgrimage,
    ensureFileToken,
    library: {
      loading: false,
      error: null as string | null,
      planDays: [] as MockDay[],
      eventsByDay: new Map<string, MockEvent[]>(),
      load: loadLibrary,
    },
    pilgrimage: {
      loading: false,
      error: null as string | null,
      active: { id: 'pil-1', name: 'Pielgrzymka testowa' } as { id: string; name: string } | null,
      load: loadPilgrimage,
    },
  }
})

vi.mock('@/stores/session', () => ({
  sessionClient: { ensureFileToken: harness.ensureFileToken },
  useSessionStore: () => ({
    isAuthenticated: true,
    loadRepos: async () => ({
      calendar: {
        feedUrl: async () => ({ ok: true, data: 'https://example.com/feed.ics' }),
        eventIcsUrl: (url: string, id: string) => `${url}?event=${id}`,
      },
    }),
  }),
}))

vi.mock('@/stores/library', () => ({ useLibraryStore: () => harness.library }))
vi.mock('@/stores/pilgrimage', () => ({ usePilgrimageStore: () => harness.pilgrimage }))

const mountView = async () => {
  const wrapper = mount(PlanView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QIcon, QImg, QItem, QItemLabel, QItemSection, QList },
    },
  })
  await flushPromises()
  return wrapper
}

describe('PlanView (PR-11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.library.loading = false
    harness.library.error = null
    harness.library.planDays = []
    harness.library.eventsByDay = new Map()
    harness.pilgrimage.loading = false
    harness.pilgrimage.error = null
    harness.pilgrimage.active = { id: 'pil-1', name: 'Pielgrzymka testowa' }
  })

  it('podczas ładowania pokazuje szkielet, nie komunikat o braku publikacji', async () => {
    harness.library.loading = true
    const wrapper = await mountView()

    expect(wrapper.findComponent(ListSkeleton).exists()).toBe(true)
    expect(wrapper.find('[data-testid="plan-empty"]').exists()).toBe(false)
  })

  it('błąd sieci pokazuje komunikat i ponawia ładowanie', async () => {
    harness.library.error = 'Brak sieci'
    const wrapper = await mountView()

    expect(wrapper.get('[data-testid="plan-error"]').text()).toContain('Nie udało się wczytać planu')
    expect(wrapper.find('[data-testid="plan-empty"]').exists()).toBe(false)

    const retry = wrapper.findAll('button').find((button) => button.text().includes('Spróbuj ponownie'))
    await retry?.trigger('click')
    await flushPromises()

    expect(harness.loadLibrary).toHaveBeenCalledWith('pil-1')
  })

  it('pusty plan pokazuje odrębny komunikat', async () => {
    const wrapper = await mountView()

    expect(wrapper.get('[data-testid="plan-empty"]').text()).toContain('Plan nie został jeszcze opublikowany')
  })

  it('renderuje dni i wydarzenia, gdy plan jest opublikowany', async () => {
    harness.library.planDays = [
      {
        id: 'day-1',
        pilgrimage: 'pil-1',
        dayNumber: 1,
        date: '2026-08-01',
        route: 'Warszawa - Częstochowa',
        isPublished: true,
      },
    ]
    harness.library.eventsByDay = new Map([
      [
        'day-1',
        [
          {
            id: 'ev-1',
            day: 'day-1',
            slug: 'msza-poranna',
            title: 'Msza poranna',
            startsAt: '2026-08-01T06:00:00.000Z',
            placeName: 'Katedra',
          },
        ],
      ],
    ])
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('Dzień 1')
    expect(wrapper.text()).toContain('Msza poranna')
    expect(wrapper.find('[data-testid="plan-empty"]').exists()).toBe(false)
  })

  it('pokazuje miniaturę tylko przy wydarzeniu ze zdjęciem (ADR-0102)', async () => {
    vi.stubEnv('VITE_PB_URL', 'http://pb.test')
    try {
      harness.library.planDays = [
        {
          id: 'day-1',
          pilgrimage: 'pil-1',
          dayNumber: 1,
          date: '2026-08-01',
          isPublished: true,
        },
      ]
      harness.library.eventsByDay = new Map([
        [
          'day-1',
          [
            {
              id: 'ev-1',
              day: 'day-1',
              slug: 'zbiorka',
              title: 'Zbiórka',
              startsAt: '2026-08-01T06:00:00.000Z',
              image: 'zbiorka.webp',
            },
            {
              id: 'ev-2',
              day: 'day-1',
              slug: 'msza',
              title: 'Msza',
              startsAt: '2026-08-01T08:00:00.000Z',
            },
          ],
        ],
      ])
      const wrapper = await mountView()

      const images = wrapper.findAllComponents(QImg)
      expect(images).toHaveLength(1)
      const src = String(images[0]?.props('src'))
      expect(src).toContain('/api/files/events/ev-1/zbiorka.webp')
      expect(src).toContain('token=file-tok-123')
      expect(harness.ensureFileToken).toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

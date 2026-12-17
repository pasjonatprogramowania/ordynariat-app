/**
 * Szczegóły wydarzenia planu (ADR-0100): zdjęcie wydarzenia z pliku
 * chronionego (token plików) i brak jakiegokolwiek obrazu bez zdjęcia.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QIcon, QImg, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import EventView from '../EventView.vue'

interface MockEvent {
  id: string
  pilgrimage: string
  day: string
  slug: string
  title: string
  type: string
  startsAt: string
  image?: string
}

const harness = vi.hoisted(() => ({
  event: null as MockEvent | null,
  ensureFileToken: vi.fn(async () => 'file-tok-123'),
}))

vi.mock('vue-router', () => ({ useRoute: () => ({ params: { slug: 'msza-poranna' } }) }))
vi.mock('@/stores/library', () => ({
  useLibraryStore: () => ({ eventBySlug: () => harness.event }),
}))
vi.mock('@/stores/session', () => ({
  sessionClient: { ensureFileToken: harness.ensureFileToken },
}))

const eventRecord = (overrides: Partial<MockEvent> = {}): MockEvent => ({
  id: 'ev-1',
  pilgrimage: 'p1',
  day: 'd1',
  slug: 'msza-poranna',
  title: 'Msza poranna',
  type: 'mass',
  startsAt: '2026-08-15T06:00:00.000Z',
  ...overrides,
})

async function mountView() {
  const wrapper = mount(EventView, {
    global: { plugins: [Quasar, i18n], components: { QBtn, QCard, QIcon, QImg } },
  })
  await flushPromises()
  return wrapper
}

describe('EventView (ADR-0100)', () => {
  beforeEach(() => {
    harness.event = eventRecord()
    harness.ensureFileToken.mockClear()
  })

  it('renderuje zdjęcie wydarzenia podpisane tokenem plików, nie tokenem sesji', async () => {
    vi.stubEnv('VITE_PB_URL', 'http://pb.test')
    try {
      harness.event = eventRecord({ image: 'foto.webp' })
      const wrapper = await mountView()

      const img = wrapper.findComponent(QImg)
      expect(img.exists()).toBe(true)
      const src = String(img.props('src'))
      expect(src).toContain('/api/files/events/ev-1/foto.webp')
      expect(src).toContain('token=file-tok-123')
      expect(harness.ensureFileToken).toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('wydarzenie bez zdjęcia nie renderuje img ani pustej ramki', async () => {
    const wrapper = await mountView()

    expect(wrapper.findComponent(QImg).exists()).toBe(false)
    expect(wrapper.text()).toContain('Msza poranna')
  })
})

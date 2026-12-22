/**
 * Testy listy pokojów czatu (ChatListView) w układzie WhatsAppa:
 * wyszukiwanie oraz filtrowanie (Wszystkie / Grupy / Pielgrzymka).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import pl from '@/locales/pl.json'
import ChatListView from '@/views/ChatListView.vue'

const pushMock = vi.fn()

const chatState = reactive({
  rooms: [
    {
      id: 'r1',
      name: 'Pielgrzymka Wojskowa',
      pilgrimage: 'pg1',
      group: '',
      lastMessageAt: '2026-11-12T10:00:00Z',
    },
    {
      id: 'r2',
      name: 'Grupa św. Krzysztofa',
      pilgrimage: 'pg1',
      group: 'g1',
      lastMessageAt: '2026-11-12T11:00:00Z',
    },
  ],
  sortedRooms: [
    {
      id: 'r2',
      name: 'Grupa św. Krzysztofa',
      pilgrimage: 'pg1',
      group: 'g1',
      lastMessageAt: '2026-11-12T11:00:00Z',
    },
    {
      id: 'r1',
      name: 'Pielgrzymka Wojskowa',
      pilgrimage: 'pg1',
      group: '',
      lastMessageAt: '2026-11-12T10:00:00Z',
    },
  ],
  unreadCounts: {} as Record<string, number>,
  mentionsByRoom: { r2: 1 } as Record<string, number>,
  mutedRoomIds: {} as Record<string, boolean>,
  lastBodies: {} as Record<string, string>,
  directory: [],
  loadingRooms: false,
  loadingDirectory: false,
  realtimeConnected: true,
  error: null,
  loadRooms: vi.fn(async () => undefined),
  loadRoomPrefs: vi.fn(async () => undefined),
  loadDirectory: vi.fn(async () => undefined),
  openDirectRoom: vi.fn(async () => null),
  ensureRealtime: vi.fn(),
})

vi.mock('vue-router', () => ({ useRouter: () => ({ push: pushMock }) }))
vi.mock('@/app/composables/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: ref(true) }),
}))
vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ userId: 'u-me', user: { id: 'u-me', role: 'user' } }),
}))
vi.mock('@/stores/chat', () => ({ useChatStore: () => chatState }))
const groupState = reactive({ disabled: [] as string[] })
vi.mock('@/stores/groupFeatures', () => ({ useGroupFeaturesStore: () => groupState }))
vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pg1', name: 'Pielgrzymka' } }),
}))
vi.mock('@/features/chat/cache', () => ({ loadRoomCache: vi.fn(async () => null) }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

describe('ChatListView: wyszukiwanie i filtry pokoi', () => {
  beforeEach(() => {
    groupState.disabled = []
    vi.mocked(chatState.loadRooms).mockClear()
    vi.mocked(chatState.ensureRealtime).mockClear()
  })

  it('przy wyłączonym czacie nie ładuje pokoi ani nie startuje realtime (ADR-0117)', async () => {
    groupState.disabled = ['chat']
    mount(ChatListView, {
      global: { plugins: [Quasar, i18n], stubs: { RouterLink: true } },
    })
    await flushPromises()

    expect(chatState.loadRooms).not.toHaveBeenCalled()
    expect(chatState.ensureRealtime).not.toHaveBeenCalled()
  })

  it('filtruje listę rozmów wg wyszukiwarki i pigułek filtrów', async () => {
    const wrapper = mount(ChatListView, {
      global: {
        plugins: [Quasar, i18n],
        stubs: {
          RouterLink: true,
          QPage: { template: '<div class="q-page"><slot /></div>' },
        },
      },
    })
    await flushPromises()

    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(2)

    await wrapper.get('[data-testid="chat-filter-menu"]').trigger('click')
    await wrapper.get('[data-testid="chat-filter-groups"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('Grupa św. Krzysztofa')

    await wrapper.get('[data-testid="chat-filter-menu"]').trigger('click')
    await wrapper.get('[data-testid="chat-filter-mentions"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="chat-mentions-total-badge"]').text()).toBe('1')

    await wrapper.get('[data-testid="chat-filter-menu"]').trigger('click')
    await wrapper.get('[data-testid="chat-filter-all"]').trigger('click')
    const input = wrapper.get('[data-testid="chat-search-input"]')
    await input.setValue('Wojskowa')
    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('Pielgrzymka Wojskowa')
  })
})

import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
import AdminChatListView from '../AdminChatListView.vue'
import AdminChatRoomView from '../AdminChatRoomView.vue'

const mocks = vi.hoisted(() => ({
  loadRooms: vi.fn(async () => undefined),
  loadMessages: vi.fn(async () => undefined),
  loadPins: vi.fn(async () => undefined),
  loadDirectory: vi.fn(async () => undefined),
  loadRoomPrefs: vi.fn(async () => undefined),
  ensureRealtime: vi.fn(),
  markRead: vi.fn(),
  shareHistory: vi.fn(async () => ({ ok: true })),
}))

vi.mock('@/stores/chat', () => ({
  useAdminChatStore: () => ({
    rooms: [
      {
        id: 'r-g1',
        pilgrimage: 'pg1',
        group: 'g1',
        roomType: 'group',
        dmParticipants: [],
        name: 'Grupa Biała',
        lastMessageAt: '2026-08-15T10:00:00Z',
      },
      {
        id: 'r-g2',
        pilgrimage: 'pg1',
        group: 'g2',
        roomType: 'group',
        dmParticipants: [],
        name: 'Grupa Czerwona',
        lastMessageAt: '2026-08-15T11:00:00Z',
      },
    ],
    sortedRooms: [
      {
        id: 'r-g2',
        pilgrimage: 'pg1',
        group: 'g2',
        roomType: 'group',
        dmParticipants: [],
        name: 'Grupa Czerwona',
        lastMessageAt: '2026-08-15T11:00:00Z',
      },
      {
        id: 'r-g1',
        pilgrimage: 'pg1',
        group: 'g1',
        roomType: 'group',
        dmParticipants: [],
        name: 'Grupa Biała',
        lastMessageAt: '2026-08-15T10:00:00Z',
      },
    ],
    messagesByRoom: { 'r-g1': [] },
    reactionsByMessage: {},
    polls: {},
    votesByPoll: {},
    pinsByRoom: { 'r-g1': [] },
    mutedRoomIds: {},
    unreadCounts: {},
    mentionsByRoom: {},
    lastBodies: {},
    directory: [],
    loadingRooms: false,
    loadingMessages: {},
    loadingDirectory: false,
    realtimeConnected: true,
    officialPhoneForRoom: () => '+48500100200',
    loadRooms: mocks.loadRooms,
    loadMessages: mocks.loadMessages,
    loadPins: mocks.loadPins,
    loadDirectory: mocks.loadDirectory,
    loadRoomPrefs: mocks.loadRoomPrefs,
    ensureRealtime: mocks.ensureRealtime,
    markRead: mocks.markRead,
    shareHistory: mocks.shareHistory,
  }),
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    activeId: 'pg1',
    active: { id: 'pg1', name: 'Pielgrzymka Wojskowa 2026' },
  }),
}))

vi.mock('@/stores/adminSession', () => ({
  adminClient: { fileUrl: () => '' },
  adminRepos: { mapPoints: { list: vi.fn(async () => ({ ok: true, data: [] })) } },
  useAdminSessionStore: () => ({
    userId: 'u-adm',
    user: { id: 'u-adm', role: 'admin', name: 'Organizator' },
    isStaff: true,
  }),
}))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/komunikacja', name: 'admin-chat', component: { template: '<div />' } },
      { path: '/komunikacja/:roomId', name: 'admin-chat-room', component: { template: '<div />' } },
      { path: '/punkty', name: 'admin-map-points', component: { template: '<div />' } },
    ],
  })

describe('AdminChatViews', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('AdminChatListView wyświetla wszystkie grupy pielgrzymki na współdzielonym ChatListPanel', async () => {
    const router = makeRouter()
    await router.push('/komunikacja')
    await router.isReady()

    const wrapper = mount(AdminChatListView, {
      global: {
        plugins: [Quasar, i18n, router],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(2)
    expect(wrapper.text()).toContain('Grupa Czerwona')
    expect(wrapper.text()).toContain('Grupa Biała')
    expect(wrapper.text()).toContain('Pielgrzymka Wojskowa 2026')
  })

  it('AdminChatRoomView ładuje wybrany pokój i renderuje wspólny panel pokoju z telefonem GSM', async () => {
    const router = makeRouter()
    await router.push('/komunikacja/r-g1')
    await router.isReady()

    const wrapper = mount(AdminChatRoomView, {
      global: {
        plugins: [Quasar, i18n, router],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(mocks.loadMessages).toHaveBeenCalledWith('r-g1')
    expect(wrapper.text()).toContain('Grupa Biała')
    expect(wrapper.find('[data-testid="chat-call-btn"]').exists()).toBe(false)
    await wrapper.get('[data-testid="chat-room-info-trigger"]').trigger('click')
    await flushPromises()
    const infoCallBtn = document.body.querySelector('[data-testid="chat-info-call-btn"]')
    expect(infoCallBtn?.getAttribute('href')).toBe('tel:+48500100200')
    wrapper.unmount()
  })
})

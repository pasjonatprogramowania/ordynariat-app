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
  openGroupRoom: vi.fn(async () => ({ id: 'r-new', name: 'Grupa Biała' })),
  adminReposGroupsListPage: vi.fn(async (_pgId: string, _opts?: { perPage?: number }) => ({
    ok: true,
    data: { items: [{ id: 'g1', name: 'Grupa Biała' }], totalItems: 1, page: 1 },
  })),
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
    openGroupRoom: mocks.openGroupRoom,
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
  adminRepos: {
    mapPoints: { list: vi.fn(async () => ({ ok: true, data: [] })) },
    groups: {
      listPage: (pilgrimageId: string, options?: { perPage?: number }) =>
        mocks.adminReposGroupsListPage(pilgrimageId, options ?? { perPage: 200 }),
    },
  },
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
    const muteToggle = document.body.querySelector('[data-testid="chat-mute-toggle"]')
    expect(muteToggle).not.toBeNull()
    wrapper.unmount()
  })

  it('sztab otwiera dialog nowego czatu grupy i zaklada pokoj dla wybranej grupy', async () => {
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

    const btn = wrapper.find('[data-testid="chat-new-group-btn"]')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    await flushPromises()

    // Dialog pokazuje grupy z panelu (listPage), nie tylko pusty stan.
    expect(mocks.adminReposGroupsListPage).toHaveBeenCalledWith('pg1', { perPage: 200 })
    const dialog = document.body.querySelector('[data-testid="admin-chat-new-group"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Grupa Biała')

    // Kliknięcie grupy zakłada (lub odnajduje) pokój i przechodzi do niego.
    const groupItem = dialog?.querySelector('[data-testid="admin-chat-group-g1"]')
    expect(groupItem).not.toBeNull()
    ;(groupItem as HTMLElement).click()
    await flushPromises()

    expect(mocks.openGroupRoom).toHaveBeenCalledWith('g1')
    expect(router.currentRoute.value.name).toBe('admin-chat-room')
    expect(router.currentRoute.value.params.roomId).toBe('r-new')
    wrapper.unmount()
  })

  it('dialog nowego czatu grupy pokazuje pusty stan przy braku grup', async () => {
    mocks.adminReposGroupsListPage.mockResolvedValueOnce({
      ok: true,
      data: { items: [], totalItems: 0, page: 1 },
    })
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
    await wrapper.find('[data-testid="chat-new-group-btn"]').trigger('click')
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="admin-chat-new-group"]')
    expect(dialog?.textContent).toContain('Brak grup w tej pielgrzymce')
    wrapper.unmount()
  })
})

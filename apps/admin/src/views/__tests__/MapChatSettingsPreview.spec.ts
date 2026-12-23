import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { QBtn, QCard, QIcon, QInput, QSelect, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import i18n from '@/i18n'
import { ADMIN_VIEW_MODE_KEY, useAdminViewModeStore } from '@/stores/viewMode'
import MapPointsView from '../MapPointsView.vue'
import AdminChatListView from '../AdminChatListView.vue'
import AdminChatRoomView from '../AdminChatRoomView.vue'
import SettingsView from '../SettingsView.vue'

const mocks = vi.hoisted(() => ({
  mapPointsList: vi.fn(),
  mapPointsListPage: vi.fn(),
  mapRoutesListPage: vi.fn(),
  loadRooms: vi.fn(async () => undefined),
  loadMessages: vi.fn(async () => undefined),
  ensureRealtime: vi.fn(),
}))

const rooms = [
  {
    id: 'r-g1',
    pilgrimage: 'pg1',
    group: 'g1',
    roomType: 'group',
    dmParticipants: [],
    name: 'Grupa Biała',
    lastMessageAt: '2026-08-15T10:00:00Z',
  },
]

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/composables/useResponsiveTable', () => ({
  useResponsiveTable: () => ({
    rowsPerPage: ref(10),
    rowsPerPageOptions: [10, 25, 50],
    isGrid: computed(() => false),
  }),
}))

vi.mock('@/utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csv')>()
  return { ...actual, downloadCsv: vi.fn(async () => true) }
})

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    activeId: 'pg1',
    active: { id: 'pg1', name: 'Pielgrzymka Wojskowa 2026' },
    hasContext: true,
    available: [{ id: 'pg1', name: 'Pielgrzymka Wojskowa 2026' }],
    syncFromRoute: vi.fn(),
    load: vi.fn(async () => undefined),
  }),
}))

vi.mock('@/stores/adminSession', () => ({
  adminClient: { fileUrl: () => '', ensureFileToken: async () => '' },
  adminRepos: {
    mapPoints: { list: mocks.mapPointsList, listPage: mocks.mapPointsListPage },
    mapRoutes: { listPage: mocks.mapRoutesListPage },
  },
  useAdminSessionStore: () => ({
    userId: 'u1',
    user: { id: 'u1', role: 'admin', name: 'Organizator' },
    isStaff: true,
    canEdit: true,
  }),
}))

vi.mock('@/stores/chat', () => ({
  useAdminChatStore: () => ({
    rooms,
    unsentByRoom: {},
    sortedRooms: rooms,
    messagesByRoom: {
      'r-g1': [
        {
          id: 'm1',
          room: 'r-g1',
          author: 'u2',
          authorName: 'Anna',
          body: 'Hej',
          type: 'text',
          attachments: [],
          linkUrls: [],
          dmParticipants: [],
          mentions: [],
          created: '2026-08-15T10:00:00Z',
        },
      ],
    },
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
    attendanceChecks: {},
    prefsByRoom: {},
    officialPhoneForRoom: () => '',
    loadRooms: mocks.loadRooms,
    loadMessages: mocks.loadMessages,
    loadPins: vi.fn(async () => undefined),
    loadDirectory: vi.fn(async () => undefined),
    loadRoomPrefs: vi.fn(async () => undefined),
    ensureRealtime: mocks.ensureRealtime,
    markRead: vi.fn(),
    sendText: vi.fn(async () => ({ ok: true })),
  }),
}))

vi.mock('leaflet', () => {
  const layer = () => ({ clearLayers: vi.fn(), addTo: vi.fn(), addLayer: vi.fn() })
  const mapObject = () => {
    const self = {
      on: vi.fn(),
      remove: vi.fn(),
      invalidateSize: vi.fn(),
      setView: vi.fn(),
      getZoom: () => 16,
      project: () => ({ x: 0, y: 0 }),
      unproject: () => ({ lat: 0, lng: 0 }),
      fitBounds: vi.fn(),
    }
    self.setView.mockReturnValue(self)
    return self
  }
  return {
    default: {
      divIcon: () => ({}),
      marker: () => ({ bindPopup: () => ({ addTo: () => ({}) }), on: vi.fn() }),
      polyline: () => ({ bindPopup: () => ({}) }),
      control: { zoom: () => ({ addTo: vi.fn() }) },
      tileLayer: () => ({ addTo: vi.fn() }),
      layerGroup: () => ({ ...layer(), addTo: () => layer() }),
      latLngBounds: () => ({}),
      point: () => ({}),
      map: mapObject,
    },
  }
})

const point = (id: string, name: string, isPublished: boolean) => ({
  id,
  pilgrimage: 'pg1',
  name,
  lat: 52.23,
  lng: 21.01,
  category: 'sanktuarium',
  isPublished,
})

const wrappers: VueWrapper[] = []

const preparedRoute = async (path: string) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/mapa/:id', name: 'admin-mappoints', component: MapPointsView },
      { path: '/komunikacja', name: 'admin-chat', component: { template: '<div />' } },
      { path: '/komunikacja/:roomId', name: 'admin-chat-room', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

const mountWithRouter = async (component: unknown, path: string) => {
  const router = await preparedRoute(path)
  const wrapper = mount(component as never, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBtn, QCard, QIcon, QInput, QSelect },
      stubs: { MapPointFormDialog: true, MapRouteFormDialog: true },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  vi.clearAllMocks()
  document.documentElement.style.fontSize = ''
  document.documentElement.style.backgroundColor = ''
  delete document.documentElement.dataset.theme
  mocks.mapPointsListPage.mockResolvedValue({
    ok: true,
    data: {
      items: [point('p1', 'Jasna Góra', true), point('p2', 'Szkic punktu', false)],
      totalItems: 2,
      page: 1,
    },
  })
  mocks.mapPointsList.mockResolvedValue({
    ok: true,
    data: [
      { id: 'p1', name: 'Jasna Góra' },
      { id: 'p2', name: 'Szkic punktu' },
    ],
  })
  mocks.mapRoutesListPage.mockResolvedValue({
    ok: true,
    data: { items: [], totalItems: 0, page: 1 },
  })
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('MapPointsView w trybie podglądu i edycji', () => {
  it('podgląd pokazuje mapę i tylko opublikowane punkty, bez akcji edycji', async () => {
    useAdminViewModeStore().setMode('preview')
    const { wrapper } = await mountWithRouter(MapPointsView, '/mapa/pg1')

    expect(wrapper.find('[data-testid="admin-mappoints-map"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-mappoints-import-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-mappoints-bulk"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-mappoints-table"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-maproutes-table"]').exists()).toBe(false)

    const list = wrapper.get('[data-testid="admin-mappoints-preview-list"]')
    expect(list.text()).toContain('Jasna Góra')
    expect(list.text()).not.toContain('Szkic punktu')
  })

  it('edycja pokazuje import i tabelę punktów', async () => {
    useAdminViewModeStore().setMode('edit')
    const { wrapper } = await mountWithRouter(MapPointsView, '/mapa/pg1')

    expect(wrapper.find('[data-testid="admin-mappoints-import-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-mappoints-table"]').exists()).toBe(true)
  })
})

describe('AdminChatListView w trybie podglądu i edycji', () => {
  it('podgląd ukrywa tworzenie czatu, ale pokój nadal otwiera rozmowę', async () => {
    useAdminViewModeStore().setMode('preview')
    const { wrapper, router } = await mountWithRouter(AdminChatListView, '/komunikacja')

    expect(wrapper.find('[data-testid="chat-new-group-btn"]').exists()).toBe(false)
    await wrapper.findComponent(QInput).setValue('Grupa')
    expect(wrapper.find('[data-testid="chat-new-direct-btn"]').exists()).toBe(false)

    await wrapper.get('[data-testid="chat-room-r-g1"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-chat-room')
    expect(router.currentRoute.value.params.roomId).toBe('r-g1')
  })

  it('edycja pokazuje przycisk nowego czatu grupy', async () => {
    useAdminViewModeStore().setMode('edit')
    const { wrapper } = await mountWithRouter(AdminChatListView, '/komunikacja')

    expect(wrapper.find('[data-testid="chat-new-group-btn"]').exists()).toBe(true)
  })
})

describe('AdminChatRoomView w trybie podglądu i edycji', () => {
  it('podgląd ukrywa composer i akcje sztabu', async () => {
    useAdminViewModeStore().setMode('preview')
    const { wrapper } = await mountWithRouter(AdminChatRoomView, '/komunikacja/r-g1')

    expect(wrapper.find('[data-testid="chat-composer-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-send-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-attendance-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-announcement-open"]').exists()).toBe(false)
  })

  it('edycja pokazuje composer i przycisk wysyłania', async () => {
    useAdminViewModeStore().setMode('edit')
    const { wrapper } = await mountWithRouter(AdminChatRoomView, '/komunikacja/r-g1')

    expect(wrapper.find('[data-testid="chat-composer-form"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-send-btn"]').exists()).toBe(true)
  })
})

describe('SettingsView nie zmienia trybu widoku', () => {
  it('motyw i rozmiar tekstu działają, a tryb podglądu zostaje zapisany', async () => {
    localStorage.setItem(ADMIN_VIEW_MODE_KEY, 'preview')
    const wrapper = mount(SettingsView, {
      global: {
        plugins: [Quasar, i18n],
        components: { QBtn, QCard, QIcon, QSelect },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()

    const themeBefore = document.documentElement.dataset.theme
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(document.documentElement.dataset.theme).not.toBe(themeBefore)

    wrapper.getComponent(QSelect).vm.$emit('update:model-value', 120)
    await flushPromises()
    expect(document.documentElement.style.fontSize).toBe('120%')

    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('preview')
  })
})

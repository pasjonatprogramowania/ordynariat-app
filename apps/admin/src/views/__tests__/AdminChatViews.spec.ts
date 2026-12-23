import { flushPromises, mount } from '@vue/test-utils'
import { Notify, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ChatRoomPanel from '@ordynariat/ui/ChatRoomPanel.vue'
import ChatE2eeQrUnlockDialog from '@ordynariat/ui/ChatE2eeQrUnlockDialog.vue'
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
  stopRealtime: vi.fn(),
  markRead: vi.fn(),
  shareHistory: vi.fn(async () => ({ ok: true })),
  openGroupRoom: vi.fn(async () => ({ id: 'r-new', name: 'Grupa Biała' })),
  adminReposGroupsListPage: vi.fn(async (_pgId: string, _opts?: { perPage?: number }) => ({
    ok: true,
    data: { items: [{ id: 'g1', name: 'Grupa Biała' }], totalItems: 1, page: 1 },
  })),
  newsCreate: vi.fn(async (_payload?: Record<string, unknown>) => ({ ok: true, data: { id: 'n-new' } })),
  sendText: vi.fn(async () => ({ ok: true })),
  createPoll: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  dismissE2eeNotice: vi.fn(),
  e2eeNotice: false,
  userId: 'u-adm',
  unsentByRoom: {} as Record<string, string>,
  contextActive: { id: 'pg1', name: 'Pielgrzymka Wojskowa 2026', chatDisabled: false },
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('quasar')
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/chat', async () => {
  const { reactive } = await import('vue')
  // Jeden stan na plik, jak w prawdziwym magazynie: przeżywa zamknięcie widoku.
  mocks.unsentByRoom = reactive<Record<string, string>>({})
  return {
    useAdminChatStore: () => ({
      unsentByRoom: mocks.unsentByRoom,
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
      stopRealtime: mocks.stopRealtime,
      markRead: mocks.markRead,
      shareHistory: mocks.shareHistory,
      openGroupRoom: mocks.openGroupRoom,
      sendText: mocks.sendText,
      createPoll: mocks.createPoll,
      get e2eeAutoProtectedNotice() {
        return mocks.e2eeNotice
      },
      dismissE2eeAutoProtectedNotice: mocks.dismissE2eeNotice,
      startE2eeQrUnlock: vi.fn(),
      pollE2eeQrUnlock: vi.fn(),
    }),
  }
})

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    activeId: 'pg1',
    active: mocks.contextActive,
  }),
}))

vi.mock('@/stores/adminSession', () => ({
  adminClient: { fileUrl: () => '', ensureFileToken: async () => '' },
  adminRepos: {
    mapPoints: { list: vi.fn(async () => ({ ok: true, data: [] })) },
    groups: {
      listPage: (pilgrimageId: string, options?: { perPage?: number }) =>
        mocks.adminReposGroupsListPage(pilgrimageId, options ?? { perPage: 200 }),
    },
    news: { create: (payload: Record<string, unknown>) => mocks.newsCreate(payload) },
  },
  useAdminSessionStore: () => ({
    userId: mocks.userId,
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
      { path: '/pielgrzymki', name: 'admin-pilgrimages', component: { template: '<div />' } },
      { path: '/punkty', name: 'admin-map-points', component: { template: '<div />' } },
    ],
  })

describe('AdminChatViews', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.contextActive.chatDisabled = false
    mocks.e2eeNotice = false
    for (const key of Object.keys(mocks.unsentByRoom)) delete mocks.unsentByRoom[key]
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
    // ADR-0053: sztab (admin i opiekun) widzi ręczne dopisywanie do grupy.
    expect(document.body.querySelector('[data-testid="chat-manage-group"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('ogłoszenie z czatu zapisuje aktualność i wysyła wiadomość na czacie', async () => {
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

    await wrapper.get('[data-testid="chat-composer-add"]').trigger('click')
    await flushPromises()
    const openAnnouncement = document.body.querySelector('[data-testid="chat-announcement-open"]')
    expect(openAnnouncement).not.toBeNull()
    ;(openAnnouncement as HTMLElement).click()
    await flushPromises()
    const dialog = document.body.querySelector('[data-testid="chat-publish-news-dialog"]')
    expect(dialog).not.toBeNull()
    const title = dialog?.querySelector('[data-testid="chat-publish-news-title"]') as HTMLInputElement
    const body = dialog?.querySelector('[data-testid="chat-publish-news-body"]') as HTMLTextAreaElement
    title.value = 'Ogłoszenie z czatu'
    title.dispatchEvent(new Event('input', { bubbles: true }))
    body.value = 'Zbiórka o 6:30'
    body.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    const confirm = dialog?.querySelector('[data-testid="chat-publish-news-confirm"]') as HTMLElement
    expect(confirm.hasAttribute('disabled')).toBe(false)
    confirm.click()
    await flushPromises()

    expect(mocks.newsCreate).toHaveBeenCalledTimes(1)
    expect(mocks.newsCreate.mock.calls[0]?.[0]).toMatchObject({
      pilgrimage: 'pg1',
      title: 'Ogłoszenie z czatu',
      body: 'Zbiórka o 6:30',
      isPublished: true,
    })
    expect(mocks.sendText).toHaveBeenCalledWith('r-g1', 'Ogłoszenie z czatu\nZbiórka o 6:30')
    wrapper.unmount()
  })

  describe('nieudane wysłanie (#809)', () => {
    const openRoom = async () => {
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
      return wrapper
    }
    const failed = { ok: false, error: { message: 'Brak połączenia', retryable: true } }

    it('tekst wraca do pola, a nowo zaczętego nie nadpisuje', async () => {
      const wrapper = await openRoom()
      const input = wrapper.get<HTMLTextAreaElement>('[data-testid="chat-composer-input"]')
      const send = async (whilePending = '') => {
        let settle!: (value: unknown) => void
        mocks.sendText.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)) as never)
        await input.setValue('Zbiórka o 8')
        await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
        expect(input.element.value).toBe('')
        if (whilePending) await input.setValue(whilePending)
        settle(failed)
        await flushPromises()
      }
      await send()
      expect(input.element.value).toBe('Zbiórka o 8')
      expect(wrapper.text()).toContain('Brak połączenia')
      await send('Nowa treść')
      expect(input.element.value).toBe('Nowa treść')
      wrapper.unmount()
    })

    it('odrzucona ankieta pokazuje błąd', async () => {
      const wrapper = await openRoom()
      mocks.createPoll.mockResolvedValueOnce(failed)
      wrapper
        .findComponent(ChatRoomPanel)
        .vm.$emit('createPoll', { question: 'Kiedy?', options: ['Rano', 'Wieczorem'], multi: false })
      await flushPromises()
      expect(wrapper.text()).toContain('Brak połączenia')
      wrapper.unmount()
    })

    it('zmiana pokoju w trakcie wysyłania: tekst czeka w banerze, a błąd leci powiadomieniem (#810)', async () => {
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
      const input = wrapper.get<HTMLTextAreaElement>('[data-testid="chat-composer-input"]')
      let settle!: (value: unknown) => void
      mocks.sendText.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)) as never)
      await input.setValue('Zbiórka o 8')
      await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
      await router.push('/komunikacja/r-g2')
      await flushPromises()
      settle(failed)
      await flushPromises()

      expect(Notify.create).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'negative', message: 'Brak połączenia' }),
      )
      // Po powrocie do pokoju, z którego wysyłano, tekst czeka w banerze.
      await router.push('/komunikacja/r-g1')
      await flushPromises()
      expect(wrapper.get('[data-testid="chat-unsent-banner"]').text()).toContain('Zbiórka o 8')
      wrapper.unmount()
    })

    it('wyjście na listę pokojów nie gubi nieudanej wiadomości, a inna osoba jej nie widzi (#810)', async () => {
      const first = await openRoom()
      let settle!: (value: unknown) => void
      mocks.sendText.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)) as never)
      await first.get('[data-testid="chat-composer-input"]').setValue('Zbiórka o 8')
      await first.get('[data-testid="chat-send-btn"]').trigger('click')
      first.unmount()
      settle(failed)
      await flushPromises()

      const second = await openRoom()
      expect(second.get('[data-testid="chat-unsent-banner"]').text()).toContain('Zbiórka o 8')
      second.unmount()
      mocks.userId = 'u-inny'
      try {
        const other = await openRoom()
        expect(other.find('[data-testid="chat-unsent-banner"]').exists()).toBe(false)
        other.unmount()
      } finally {
        mocks.userId = 'u-adm'
      }
    })

    it('nowa treść w polu: nieudana wiadomość trafia do baneru, „Przywróć do pola” dopisuje po nowej linii (#810)', async () => {
      const wrapper = await openRoom()
      const input = wrapper.get<HTMLTextAreaElement>('[data-testid="chat-composer-input"]')
      let settle!: (value: unknown) => void
      mocks.sendText.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)) as never)
      await input.setValue('Zbiórka o 8')
      await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
      await input.setValue('Nowa treść')
      settle(failed)
      await flushPromises()

      const banner = wrapper.get('[data-testid="chat-unsent-banner"]')
      expect(banner.text()).toContain('Zbiórka o 8')
      await banner.get('[data-testid="chat-unsent-restore"]').trigger('click')
      expect(input.element.value).toBe('Nowa treść\nZbiórka o 8')
      expect(wrapper.find('[data-testid="chat-unsent-banner"]').exists()).toBe(false)
      wrapper.unmount()
    })

    it('dwie nieudane wiadomości czekają razem, druga nie zastępuje pierwszej (#810)', async () => {
      const wrapper = await openRoom()
      const input = wrapper.get<HTMLTextAreaElement>('[data-testid="chat-composer-input"]')
      for (const text of ['Zbiórka o 8', 'Zbiórka o 9']) {
        let settle!: (value: unknown) => void
        mocks.sendText.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)) as never)
        await input.setValue(text)
        await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
        await input.setValue('Nowa treść')
        settle(failed)
        await flushPromises()
      }
      const banner = wrapper.get('[data-testid="chat-unsent-banner"]')
      expect(banner.text()).toContain('Zbiórka o 8')
      expect(banner.text()).toContain('Zbiórka o 9')
      wrapper.unmount()
    })

    it('„Odrzuć” usuwa nieudaną wiadomość z baneru (#810)', async () => {
      const wrapper = await openRoom()
      const input = wrapper.get<HTMLTextAreaElement>('[data-testid="chat-composer-input"]')
      let settle!: (value: unknown) => void
      mocks.sendText.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)) as never)
      await input.setValue('Zbiórka o 8')
      await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
      await input.setValue('Nowa treść')
      settle(failed)
      await flushPromises()

      await wrapper.get('[data-testid="chat-unsent-discard"]').trigger('click')
      expect(wrapper.find('[data-testid="chat-unsent-banner"]').exists()).toBe(false)
      expect(input.element.value).toBe('Nowa treść')
      wrapper.unmount()
    })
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

  it('wyłączony czat pielgrzymki: lista pokazuje komunikat, nie ładuje pokoi ani realtime', async () => {
    mocks.contextActive.chatDisabled = true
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

    expect(wrapper.text()).toContain('Czat jest wyłączony w tej pielgrzymce')
    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(0)
    expect(mocks.loadRooms).not.toHaveBeenCalled()
    expect(mocks.ensureRealtime).not.toHaveBeenCalled()
    expect(Notify.create).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('wyłączony czat pielgrzymki: pokój nie ładuje wiadomości, pokazuje komunikat', async () => {
    mocks.contextActive.chatDisabled = true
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

    expect(wrapper.text()).toContain('Czat jest wyłączony w tej pielgrzymce')
    expect(wrapper.find('[data-testid="chat-room-info-trigger"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="e2ee-auto-protected-notice"]').exists()).toBe(false)
    expect(mocks.loadMessages).not.toHaveBeenCalled()
    expect(mocks.ensureRealtime).not.toHaveBeenCalled()
    expect(Notify.create).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('wyłączony czat ukrywa banner E2E, a włączony pokazuje banner i panel', async () => {
    mocks.e2eeNotice = true
    mocks.contextActive.chatDisabled = true
    const router = makeRouter()
    await router.push('/komunikacja/r-g1')
    await router.isReady()

    const disabled = mount(AdminChatRoomView, {
      global: {
        plugins: [Quasar, i18n, router],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(disabled.find('[data-testid="e2ee-auto-protected-notice"]').exists()).toBe(false)
    expect(disabled.find('[data-testid="chat-room-info-trigger"]').exists()).toBe(false)
    disabled.unmount()

    mocks.contextActive.chatDisabled = false
    const enabled = mount(AdminChatRoomView, {
      global: {
        plugins: [Quasar, i18n, router],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(enabled.find('[data-testid="e2ee-auto-protected-notice"]').exists()).toBe(true)
    expect(enabled.find('[data-testid="chat-room-info-trigger"]').exists()).toBe(true)
    enabled.unmount()
  })

  it('dialog odblokowania QR nie montuje się przy wyłączonym czacie pielgrzymki', async () => {
    mocks.contextActive.chatDisabled = true
    const router = makeRouter()
    await router.push('/komunikacja/r-g1')
    await router.isReady()

    const disabled = mount(AdminChatRoomView, {
      global: {
        plugins: [Quasar, i18n, router],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(disabled.findComponent(ChatE2eeQrUnlockDialog).exists()).toBe(false)
    disabled.unmount()

    mocks.contextActive.chatDisabled = false
    const enabled = mount(AdminChatRoomView, {
      global: {
        plugins: [Quasar, i18n, router],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(enabled.findComponent(ChatE2eeQrUnlockDialog).exists()).toBe(true)
    enabled.unmount()
  })

  it('wyłączony czat: przycisk prowadzi do listy pielgrzymek', async () => {
    mocks.contextActive.chatDisabled = true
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

    await wrapper.get('[data-testid="chat-disabled-go-pilgrimages"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('admin-pilgrimages')
    wrapper.unmount()
  })
})

/**
 * ChatRoomView: mostki między czatem a treścią pielgrzymki.
 * - „Opublikuj jako aktualność” z menu wiadomości tworzy opublikowaną aktualność,
 * - „Sprawdź obecność” przekazuje pokój i osoby do store'u, a błąd pokazuje komunikat.
 */
import { flushPromises, mount } from '@vue/test-utils'
import ChatE2eeQrUnlockDialog from '@ordynariat/ui/ChatE2eeQrUnlockDialog.vue'
import ChatRoomPanel from '@ordynariat/ui/ChatRoomPanel.vue'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import pl from '@/locales/pl.json'
import ChatRoomView from '@/views/ChatRoomView.vue'

const notifyLaterMock = vi.fn()
const fileToken = vi.hoisted(() => ({ ensure: vi.fn(async (): Promise<string> => '') }))
vi.mock('@/app/notifyLater', () => ({ notifyLater: (...args: unknown[]) => notifyLaterMock(...args) }))

const newsCreate = vi.fn()
const createAttendance = vi.fn()
const confirmAttendance = vi.fn()

const chatState = reactive({
  rooms: [{ id: 'room-1', name: 'Pielgrzymka', pilgrimage: 'pg-1', roomType: 'pilgrimage' }],
  messagesByRoom: {
    'room-1': [
      {
        id: 'msg-1',
        room: 'room-1',
        author: 'u-anna',
        authorName: 'Anna Kowalska',
        body: 'Zbiórka o 8:00',
        type: 'text',
        attachments: [],
        linkUrls: [],
        poll: '',
        pilgrimage: 'pg-1',
        group: '',
        dmParticipants: [],
        mentions: [],
        created: '2026-08-15 09:00:00.000Z',
      },
    ],
  },
  loadingMessages: {},
  mutedRoomIds: {},
  pinsByRoom: {},
  reactionsByMessage: {},
  polls: {},
  votesByPoll: {},
  directory: [],
  attendanceChecks: {},
  loadingRooms: false,
  realtimeConnected: true,
  loadRooms: vi.fn(async () => undefined),
  loadMessages: vi.fn(async () => undefined),
  loadReactions: vi.fn(async () => undefined),
  loadPolls: vi.fn(async () => undefined),
  loadPins: vi.fn(async () => undefined),
  loadDirectory: vi.fn(async () => undefined),
  loadAttendance: vi.fn(async () => undefined),
  loadRoomPrefs: vi.fn(async () => undefined),
  ensureRealtime: vi.fn(),
  markRead: vi.fn(),
  sendText: vi.fn(),
  sendFiles: vi.fn(async () => ({ ok: true })),
  toggleReaction: vi.fn(async () => undefined),
  votePoll: vi.fn(async () => undefined),
  createPoll: vi.fn(async () => ({ ok: true })),
  createPin: vi.fn(async () => ({ ok: true })),
  deletePin: vi.fn(async () => ({ ok: true })),
  createAttendance,
  confirmAttendance,
  toggleMute: vi.fn(async () => undefined),
  shareHistory: vi.fn(async () => undefined),
  openDirectRoom: vi.fn(async () => null),
  startE2eeQrUnlock: vi.fn(),
  pollE2eeQrUnlock: vi.fn(),
  e2eeAutoProtectedNotice: false,
})

const sessionState = {
  userId: 'u-me',
  user: { id: 'u-me', name: 'Ola Opiekun', role: 'opiekun' },
  loadRepos: async () => ({ news: { create: newsCreate } }),
}

vi.mock('@/stores/chat', () => ({ useChatStore: () => chatState }))
vi.mock('@/stores/session', () => ({
  useSessionStore: () => sessionState,
  sessionClient: { fileUrl: () => '', ensureFileToken: () => fileToken.ensure() },
}))
vi.mock('@/stores/library', () => ({ useLibraryStore: () => ({ mapPoints: [] }) }))
const groupFeaturesState = { disabled: [] as string[] }
vi.mock('@/stores/groupFeatures', () => ({ useGroupFeaturesStore: () => groupFeaturesState }))
vi.mock('@/app/composables/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: ref(true) }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { roomId: 'room-1' } }),
  useRouter: () => ({ push: vi.fn() }),
}))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const mountView = () =>
  mount(ChatRoomView, {
    global: {
      plugins: [Quasar, i18n],
      // Komunikat o kluczach trafia do panelu nad czatem w `App.vue`, którego tu nie ma.
      stubs: { teleport: true, QPage: { template: '<div class="q-page"><slot /></div>' } },
    },
  })

describe('ChatRoomView - aktualności i obecność', () => {
  beforeEach(() => {
    notifyLaterMock.mockClear()
    newsCreate.mockReset()
    newsCreate.mockResolvedValue({ ok: true, data: { id: 'n-new' } })
    createAttendance.mockReset()
    createAttendance.mockResolvedValue({ ok: true, data: { id: 'c-new' } })
    vi.mocked(chatState.sendText).mockClear()
  })

  it('token plików nie blokuje pokoju: wiadomości (cache) ładują się, gdy sieć milczy', async () => {
    vi.mocked(chatState.loadMessages).mockClear()
    fileToken.ensure.mockImplementationOnce(() => new Promise<string>(() => undefined))
    const wrapper = mountView()
    await flushPromises()
    expect(chatState.loadMessages).toHaveBeenCalledWith('room-1')
    wrapper.unmount()
  })

  it('publikuje wiadomosc jako opublikowana aktualnosc', async () => {
    const wrapper = mountView()
    await flushPromises()

    wrapper
      .findComponent(ChatRoomPanel)
      .vm.$emit('publishNews', { title: 'Zbiórka o 8:00', body: 'Zbiórka o 8:00 przed kościołem' })
    await flushPromises()

    expect(newsCreate).toHaveBeenCalledTimes(1)
    expect(newsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimage: 'pg-1',
        title: 'Zbiórka o 8:00',
        body: 'Zbiórka o 8:00 przed kościołem',
        isPublished: true,
        authorName: 'Ola Opiekun',
      }),
    )
    expect(notifyLaterMock).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Aktualność opublikowana.' }),
    )
    wrapper.unmount()
  })

  it('ogłoszenie z czatu trafia do Aktualności i jako wiadomość w pokoju', async () => {
    const wrapper = mountView()
    await flushPromises()

    wrapper
      .findComponent(ChatRoomPanel)
      .vm.$emit('createAnnouncement', { title: 'Apel poranny', body: 'Zbiórka o 6:30' })
    await flushPromises()

    expect(newsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimage: 'pg-1',
        title: 'Apel poranny',
        body: 'Zbiórka o 6:30',
        isPublished: true,
        authorName: 'Ola Opiekun',
      }),
    )
    expect(chatState.sendText).toHaveBeenCalledWith('room-1', 'Apel poranny\nZbiórka o 6:30')
    expect(notifyLaterMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'positive', message: 'Ogłoszenie dodane.' }),
    )
    wrapper.unmount()
  })

  it('tworzy sprawdzenie obecności w bieżącym pokoju', async () => {
    const wrapper = mountView()
    await flushPromises()

    wrapper.findComponent(ChatRoomPanel).vm.$emit('createAttendance', {
      title: 'Zbiórka',
      deadline: '2099-01-01T08:00:00.000Z',
      userIds: ['u-anna'],
    })
    await flushPromises()

    expect(createAttendance).toHaveBeenCalledWith({
      room: 'room-1',
      title: 'Zbiórka',
      deadline: '2099-01-01T08:00:00.000Z',
      userIds: ['u-anna'],
    })
    wrapper.unmount()
  })

  it('błąd tworzenia obecności pokazuje komunikat API zamiast ciszy', async () => {
    createAttendance.mockResolvedValue({
      ok: false,
      error: { message: 'Godzina terminu musi być późniejsza.' },
    })
    const wrapper = mountView()
    await flushPromises()

    wrapper.findComponent(ChatRoomPanel).vm.$emit('createAttendance', {
      title: 'Zbiórka',
      deadline: '2099-01-01T08:00:00.000Z',
      userIds: ['u-anna'],
    })
    await flushPromises()

    expect(notifyLaterMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'negative', message: 'Godzina terminu musi być późniejsza.' }),
    )
    wrapper.unmount()
  })

  it('błąd tworzenia obecności bez komunikatu API pokazuje komunikat zapasowy', async () => {
    createAttendance.mockResolvedValue({ ok: false, error: { message: '' } })
    const wrapper = mountView()
    await flushPromises()

    wrapper.findComponent(ChatRoomPanel).vm.$emit('createAttendance', {
      title: 'Zbiórka',
      deadline: '2099-01-01T08:00:00.000Z',
      userIds: ['u-anna'],
    })
    await flushPromises()

    expect(notifyLaterMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'negative', message: 'Nie udało się utworzyć sprawdzenia obecności.' }),
    )
    wrapper.unmount()
  })

  it('odmowa czatu przy starcie obecności pokazuje komunikat serwera, nie ogólny brak uprawnień', async () => {
    createAttendance.mockResolvedValue({
      ok: false,
      error: {
        kind: 'forbidden',
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    })
    const wrapper = mountView()
    await flushPromises()

    wrapper.findComponent(ChatRoomPanel).vm.$emit('createAttendance', {
      title: 'Zbiórka',
      deadline: '2099-01-01T08:00:00.000Z',
      userIds: ['u-anna'],
    })
    await flushPromises()

    expect(notifyLaterMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'negative', message: 'Czat jest wyłączony w tej pielgrzymce.' }),
    )
    wrapper.unmount()
  })

  it.each([
    ['odrzucona pokazuje błąd', false, true],
    ['czekająca w kolejce nie pokazuje błędu', true, false],
  ])('ankieta %s (#809)', async (_name, queued, visible) => {
    vi.mocked(chatState.createPoll).mockResolvedValueOnce({
      ok: false,
      queued,
      error: { message: 'Ankieta odrzucona' },
    } as never)
    const wrapper = mountView()
    await flushPromises()
    wrapper
      .findComponent(ChatRoomPanel)
      .vm.$emit('createPoll', { question: 'Kiedy?', options: ['Rano', 'Wieczorem'], multi: false })
    await flushPromises()
    expect(wrapper.text().includes('Ankieta odrzucona')).toBe(visible)
    wrapper.unmount()
  })

  it('odmowa wysłania przy wyłączonym czacie pielgrzymki: jeden spokojny komunikat', async () => {
    chatState.sendText.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    })
    const wrapper = mountView()
    await flushPromises()

    wrapper.findComponent(ChatRoomPanel).vm.$emit('sendText', { body: 'Nie dojdzie', mentions: [] })
    await flushPromises()

    expect(notifyLaterMock).toHaveBeenCalledTimes(1)
    expect(notifyLaterMock).toHaveBeenCalledWith({
      type: 'warning',
      message: 'Czat jest wyłączony w tej pielgrzymce. Wiadomość nie została wysłana.',
    })
    wrapper.unmount()
  })

  it('odmowa wysłania przy wyłączonym czacie grupy: komunikat o grupie', async () => {
    chatState.sendText.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Ta funkcja jest wyłączona dla Twojej grupy.',
      },
    })
    const wrapper = mountView()
    await flushPromises()

    wrapper.findComponent(ChatRoomPanel).vm.$emit('sendText', { body: 'Nie dojdzie', mentions: [] })
    await flushPromises()

    expect(notifyLaterMock).toHaveBeenCalledTimes(1)
    expect(notifyLaterMock).toHaveBeenCalledWith({
      type: 'warning',
      message: 'Czat jest wyłączony dla Twojej grupy. Wiadomość nie została wysłana.',
    })
    wrapper.unmount()
  })

  it('banner E2E nie pokazuje się przy wyłączonym czacie pielgrzymki', async () => {
    chatState.e2eeAutoProtectedNotice = true
    groupFeaturesState.disabled = ['chat']
    const disabled = mountView()
    await flushPromises()

    expect(disabled.find('[data-testid="e2ee-auto-protected-notice"]').exists()).toBe(false)
    disabled.unmount()

    groupFeaturesState.disabled = []
    const enabled = mountView()
    await flushPromises()

    expect(enabled.find('[data-testid="e2ee-auto-protected-notice"]').exists()).toBe(true)
    enabled.unmount()
    chatState.e2eeAutoProtectedNotice = false
  })

  it('dialog odblokowania QR nie montuje się przy wyłączonym czacie pielgrzymki', async () => {
    groupFeaturesState.disabled = ['chat']
    const disabled = mountView()
    await flushPromises()

    expect(disabled.findComponent(ChatE2eeQrUnlockDialog).exists()).toBe(false)
    disabled.unmount()

    groupFeaturesState.disabled = []
    const enabled = mountView()
    await flushPromises()

    expect(enabled.findComponent(ChatE2eeQrUnlockDialog).exists()).toBe(true)
    enabled.unmount()
  })
})

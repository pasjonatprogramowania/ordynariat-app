/**
 * Testy interakcji i motywu widoku rozmowy czatu (ChatRoomView):
 * - brak zakodowanego na sztywno `bg-white` psującego tryb ciemny,
 * - pasek reakcji ukryty domyślnie, otwierany po kliknięciu albo przytrzymaniu palcem,
 * - przesunięcie palca (scroll) anuluje długie przytrzymanie.
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  ClosePopup,
  QAvatar,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QChatMessage,
  QChip,
  QDialog,
  QIcon,
  QImg,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QSeparator,
  QSkeleton,
  QTab,
  QTabs,
  QToolbar,
  QToolbarTitle,
  Quasar,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import pl from '@/locales/pl.json'
import ChatRoomView from '@/views/ChatRoomView.vue'

const toggleReactionMock = vi.fn(async () => undefined)
const votePollMock = vi.fn(async () => undefined)
const markReadMock = vi.fn()
const sendTextMock = vi.fn(async () => undefined)

const chatState = reactive({
  rooms: [{ id: 'room-1', name: 'Grupa św. Krzysztofa', pilgrimage: 'pg-1', group: 'g-1' }],
  messagesByRoom: {
    'room-1': [
      {
        id: 'msg-1',
        room: 'room-1',
        author: 'u-anna',
        authorName: 'Anna Kowalska',
        body: 'Szczęść Boże!',
        type: 'text',
        attachments: [],
        linkUrls: [],
        poll: '',
        pilgrimage: 'pg-1',
        group: 'g-1',
        dmParticipants: [],
        mentions: [],
        created: '2026-11-12T10:00:00Z',
        _state: 'sent',
      },
    ],
  },
  reactionsByMessage: {
    'msg-1': [{ id: 'r1', message: 'msg-1', user: 'u-anna', emoji: '❤️' }],
  },
  polls: {},
  votesByPoll: {},
  pinsByRoom: {},
  mutedRoomIds: {},
  directory: [],
  realtimeConnected: true,
  loadingMessages: { 'room-1': false },
  officialPhoneForRoom: () => '',
  loadRooms: vi.fn(async () => undefined),
  loadMessages: vi.fn(async () => undefined),
  loadReactions: vi.fn(async () => undefined),
  loadPoll: vi.fn(async () => undefined),
  loadPins: vi.fn(async () => undefined),
  loadDirectory: vi.fn(async () => undefined),
  loadRoomPrefs: vi.fn(async () => undefined),
  ensureRealtime: vi.fn(),
  markRead: markReadMock,
  sendText: sendTextMock,
  sendFiles: vi.fn(async () => undefined),
  toggleReaction: toggleReactionMock,
  votePoll: votePollMock,
  createPoll: vi.fn(async () => undefined),
  createPin: vi.fn(async () => undefined),
  deletePin: vi.fn(async () => undefined),
  toggleMute: vi.fn(async () => undefined),
  shareHistory: vi.fn(async () => undefined),
  openDirectRoom: vi.fn(async () => null),
})

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { roomId: 'room-1' } }),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/app/composables/useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: ref(true) }),
}))

vi.mock('@/stores/library', () => ({
  useLibraryStore: () => ({ mapPoints: [] }),
}))

vi.mock('@/stores/chat', () => ({
  useChatStore: () => chatState,
}))

vi.mock('@/stores/groupFeatures', () => ({
  useGroupFeaturesStore: () => ({ disabled: [] }),
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ userId: 'u-me', user: { id: 'u-me', role: 'user' } }),
  sessionClient: { fileUrl: () => '', ensureFileToken: async () => '' },
}))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const mountRoom = () =>
  mount(ChatRoomView, {
    global: {
      plugins: [Quasar, i18n],
      directives: { ClosePopup },
      stubs: {
        QPage: { template: '<div class="q-page"><slot /></div>' },
      },
      components: {
        QAvatar,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QChatMessage,
        QChip,
        QDialog,
        QIcon,
        QImg,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QSeparator,
        QSkeleton,
        QTab,
        QTabs,
        QToolbar,
        QToolbarTitle,
      },
    },
  })

beforeEach(() => {
  toggleReactionMock.mockClear()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ChatRoomView: motyw i reakcje po kliknięciu / przytrzymaniu', () => {
  it('nie używa zakodowanego bg-white i ukrywa selektor emoji do czasu interakcji', async () => {
    const wrapper = mountRoom()
    await flushPromises()

    expect(wrapper.html()).not.toContain('bg-white')
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="reaction-pill"]').text()).toContain('❤️')
  })

  it('otwiera pasek reakcji po kliknięciu wiadomości i wysyła wybrane emoji', async () => {
    const wrapper = mountRoom()
    await flushPromises()

    await wrapper.get('[data-testid="chat-msg-msg-1"]').trigger('click')
    const picker = wrapper.get('[data-testid="reaction-picker"]')
    expect(picker.isVisible()).toBe(true)

    const firstEmojiBtn = picker.findAll('button')[0]
    if (!firstEmojiBtn) throw new Error('expected emoji button')
    await firstEmojiBtn.trigger('click')
    expect(toggleReactionMock).toHaveBeenCalledWith('msg-1', '👍')
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(false)
  })

  it('otwiera pasek reakcji po przytrzymaniu palcem 450 ms i anuluje przy przewijaniu', async () => {
    const wrapper = mountRoom()
    await flushPromises()

    const bubble = wrapper.get('[data-testid="chat-msg-msg-1"]')
    await bubble.trigger('pointerdown', { clientX: 50, clientY: 100 })
    await bubble.trigger('pointermove', { clientX: 50, clientY: 130 })
    vi.advanceTimersByTime(500)
    await flushPromises()
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(false)

    await bubble.trigger('pointerdown', { clientX: 50, clientY: 100 })
    vi.advanceTimersByTime(460)
    await flushPromises()
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(true)
  })

  it('ignoruje ruch innego wskaźnika (np. myszy przy przewijaniu WebKit) podczas długiego przytrzymania palcem', async () => {
    const wrapper = mountRoom()
    await flushPromises()

    const bubble = wrapper.get('[data-testid="chat-msg-msg-1"]')
    await bubble.trigger('pointerdown', { pointerId: 7, pointerType: 'touch', clientX: 50, clientY: 100 })
    await bubble.trigger('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 50, clientY: 130 })
    vi.advanceTimersByTime(460)
    await flushPromises()
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(true)
  })
})

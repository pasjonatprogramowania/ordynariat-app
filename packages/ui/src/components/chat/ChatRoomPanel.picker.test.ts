import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

// #371: picker reakcji dla wiadomości u góry listy nie może wyjść nad listę (przycięty, nieklikalny w E2E).
// happy-dom nie liczy układu, więc geometrię listy, bąbelka i pickera podajemy w teście.
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const room: ChatRoom = {
  id: 'r-g1',
  pilgrimage: 'pg1',
  group: 'g1',
  roomType: 'group',
  dmParticipants: [],
  name: 'Grupa Biała',
  lastMessageAt: '2026-08-15T10:00:00Z',
}

const message: ChatMessage = {
  id: 'm1',
  room: 'r-g1',
  author: 'u-anna',
  authorName: 'Anna N.',
  body: 'Ok',
  type: 'text',
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  group: 'g1',
  dmParticipants: [],
  mentions: [],
  created: '2026-08-15T10:00:00Z',
}

const layout = { bubbleTop: 0, pickerHeight: 0 }
const rect = (top: number, height: number): DOMRect => DOMRect.fromRect({ x: 0, y: top, width: 300, height })

beforeEach(() => {
  layout.bubbleTop = 0
  layout.pickerHeight = 0
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('chat-room-messages')) return rect(0, 600)
    if (this.dataset.testid === 'chat-msg-m1') return rect(layout.bubbleTop, 40)
    return rect(0, 0)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('chat-reaction-picker') ? layout.pickerHeight : 0
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const mountPanel = () =>
  mount(ChatRoomPanel, {
    attachTo: document.body,
    props: {
      room,
      roomId: 'r-g1',
      messages: [message],
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      isStaff: false,
      directoryItems: [],
      fileUrlResolver: () => '',
    },
    global: {
      plugins: [Quasar, i18n],
      stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
    },
  })

const openPicker = async (wrapper: ReturnType<typeof mountPanel>) => {
  await wrapper.get('[data-testid="chat-msg-m1"]').trigger('click')
  await flushPromises()
  return wrapper.get('[data-testid="reaction-picker"]')
}

describe('ChatRoomPanel: położenie pickera reakcji (#371)', () => {
  it('wysoki picker nad bąbelkiem przy górze listy otwiera się pod bąbelkiem (miejsce liczone z wysokości pickera)', async () => {
    layout.bubbleTop = 80
    layout.pickerHeight = 110
    const wrapper = mountPanel()
    const picker = await openPicker(wrapper)
    expect(picker.classes()).toContain('chat-reaction-picker--below')
    wrapper.unmount()
  })

  it('gdy nad bąbelkiem jest miejsce na cały picker, zostaje nad bąbelkiem', async () => {
    layout.bubbleTop = 300
    layout.pickerHeight = 56
    const wrapper = mountPanel()
    const picker = await openPicker(wrapper)
    expect(picker.classes()).not.toContain('chat-reaction-picker--below')
    wrapper.unmount()
  })

  it('przewinięcie listy przy otwartym pickerze ponownie liczy położenie (np. trwające płynne przewijanie)', async () => {
    layout.bubbleTop = 300
    layout.pickerHeight = 56
    const wrapper = mountPanel()
    await openPicker(wrapper)
    layout.bubbleTop = 10
    await wrapper.get('.chat-room-messages').trigger('scroll')
    await flushPromises()
    expect(wrapper.get('[data-testid="reaction-picker"]').classes()).toContain('chat-reaction-picker--below')
    wrapper.unmount()
  })
})

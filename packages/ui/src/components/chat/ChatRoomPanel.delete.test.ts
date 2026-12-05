import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

// ADR-0063: usunięcie wiadomości = nagrobek widoczny dla wszystkich w pokoju.
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const groupRoom: ChatRoom = {
  id: 'r-g1',
  pilgrimage: 'pg1',
  group: 'g1',
  roomType: 'group',
  dmParticipants: [],
  name: 'Grupa Biała',
}
const dmRoom: ChatRoom = { ...groupRoom, id: 'r-dm', group: undefined, roomType: 'direct', name: 'Anna' }

const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'm1',
  room: 'r-g1',
  author: 'u-anna',
  authorName: 'Anna N.',
  body: 'Zbiórka o 7:00',
  type: 'text',
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  group: 'g1',
  dmParticipants: [],
  mentions: [],
  created: '2026-08-15T10:00:00Z',
  ...over,
})

const mountPanel = (messages: ChatMessage[], opts: { isStaff?: boolean; room?: ChatRoom } = {}) =>
  mount(ChatRoomPanel, {
    attachTo: document.body,
    props: {
      room: opts.room ?? groupRoom,
      roomId: (opts.room ?? groupRoom).id,
      messages,
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      isStaff: opts.isStaff ?? false,
      fileUrlResolver: (m: ChatMessage, f: string) => `/api/files/chat_messages/${m.id}/${f}`,
    },
    global: {
      plugins: [Quasar, i18n],
      stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
    },
  })

const openActions = async (wrapper: ReturnType<typeof mountPanel>) => {
  await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ChatRoomPanel - usuwanie wiadomości (ADR-0063)', () => {
  it('nagrobek pokazuje „Wiadomość usunięta” zamiast treści i załączników', async () => {
    const wrapper = mountPanel([
      msg({
        id: 'm-del',
        body: '',
        attachments: ['a.bin'],
        deletedAt: '2026-08-15T10:05:00Z',
        deletedBy: 'u-anna',
      }),
    ])
    await flushPromises()
    const bubble = wrapper.get('[data-testid="chat-msg-m-del"]')
    expect(bubble.get('[data-testid="chat-msg-deleted"]').text()).toContain('Wiadomość usunięta')
    expect(bubble.find('.chat-msg-text:not([data-testid="chat-msg-deleted"])').exists()).toBe(false)
    expect(bubble.find('[data-testid="chat-msg-locked"]').exists()).toBe(false)
    expect(bubble.findComponent({ name: 'ChatAttachmentList' }).exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-msg-more-btn"]').exists()).toBe(false)
  })

  it('cytat odpowiedzi na usuniętą wiadomość nie pokazuje starej treści', async () => {
    const wrapper = mountPanel([
      msg({ id: 'm-parent', body: '', deletedAt: '2026-08-15T10:05:00Z' }),
      msg({
        id: 'm-child',
        author: 'u-me',
        body: 'Odp',
        replyTo: 'm-parent',
        replyPreview: 'Zbiórka o 7:00',
      }),
    ])
    await flushPromises()
    const quote = wrapper.get('[data-testid="chat-msg-reply-m-child"]')
    expect(quote.text()).toContain('Wiadomość usunięta')
    expect(quote.text()).not.toContain('Zbiórka o 7:00')
  })

  it('autor usuwa własną wiadomość dopiero po potwierdzeniu', async () => {
    const wrapper = mountPanel([msg({ id: 'm-own', author: 'u-me' })])
    await flushPromises()
    await openActions(wrapper)
    await wrapper.get('[data-testid="chat-action-delete"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('deleteMessage')).toBeUndefined()
    const confirm = document.body.querySelector<HTMLElement>('[data-testid="chat-delete-confirm"]')
    expect(confirm).not.toBeNull()
    confirm!.click()
    await flushPromises()
    expect(wrapper.emitted('deleteMessage')).toEqual([['m-own']])
  })

  it('anulowanie potwierdzenia nie usuwa', async () => {
    const wrapper = mountPanel([msg({ id: 'm-own', author: 'u-me' })])
    await flushPromises()
    await openActions(wrapper)
    await wrapper.get('[data-testid="chat-action-delete"]').trigger('click')
    await flushPromises()
    document.body.querySelector<HTMLElement>('[data-testid="chat-delete-cancel"]')!.click()
    await flushPromises()
    expect(wrapper.emitted('deleteMessage')).toBeUndefined()
  })

  it('uczestnik nie widzi „Usuń” przy cudzej wiadomości', async () => {
    const wrapper = mountPanel([msg({ id: 'm-other' })])
    await flushPromises()
    await openActions(wrapper)
    expect(wrapper.find('[data-testid="chat-action-delete"]').exists()).toBe(false)
  })

  it('sztab usuwa cudzą wiadomość w pokoju grupy, ale nie w DM', async () => {
    const staff = mountPanel([msg({ id: 'm-other' })], { isStaff: true })
    await flushPromises()
    await openActions(staff)
    expect(staff.find('[data-testid="chat-action-delete"]').exists()).toBe(true)
    staff.unmount()

    const dm = mountPanel([msg({ id: 'm-other', room: 'r-dm', group: undefined })], {
      isStaff: true,
      room: dmRoom,
    })
    await flushPromises()
    await openActions(dm)
    expect(dm.find('[data-testid="chat-action-delete"]').exists()).toBe(false)
  })

  it('nie pokazuje „Usuń” dla wiadomości w kolejce (tmp_)', async () => {
    const wrapper = mountPanel([msg({ id: 'tmp_1', author: 'u-me' })])
    await flushPromises()
    await openActions(wrapper)
    expect(wrapper.find('[data-testid="chat-action-delete"]').exists()).toBe(false)
  })

  it('długie przytrzymanie nagrobka nie otwiera paska akcji', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mountPanel([msg({ id: 'm-del', body: '', deletedAt: '2026-08-15T10:05:00Z' })])
      await flushPromises()
      await wrapper.get('[data-testid="chat-msg-m-del"]').trigger('pointerdown', { clientX: 10, clientY: 10 })
      vi.advanceTimersByTime(1500)
      await flushPromises()
      expect(wrapper.find('[data-testid="chat-actions-bar"]').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

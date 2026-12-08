import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatDirectoryEntry, ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatListPanel from './ChatListPanel.vue'
import ChatNewDirectDialog from './ChatNewDirectDialog.vue'
import ChatRoomInfoDialog from './ChatRoomInfoDialog.vue'
import ChatRoomPanel from './ChatRoomPanel.vue'

// issue #370: awatary użytkowników (z uid) w czacie, @-podpowiedziach, uczestnikach, DM i liście osób.
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })
const DATA_URI = /^data:image\/svg\+xml;charset=utf-8,/

const groupRoom: ChatRoom = {
  id: 'r1',
  pilgrimage: 'pg1',
  group: 'g1',
  roomType: 'group',
  dmParticipants: [],
  name: 'Grupa Biała',
}
const dmRoom: ChatRoom = {
  id: 'r-dm',
  pilgrimage: 'pg1',
  roomType: 'direct',
  dmParticipants: ['u-me', 'u-2'],
  name: '',
}
const directory: ChatDirectoryEntry[] = [
  { userId: 'u-2', displayName: 'Anna N.', roleLabel: 'Uczestnik', isStaff: false },
  { userId: 'u-3', displayName: 'Jan K.', roleLabel: 'Uczestnik', isStaff: false },
]

const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'm1',
  room: 'r1',
  author: 'u-2',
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

const mountPanel = (room: ChatRoom, messages: ChatMessage[] = []) =>
  mount(ChatRoomPanel, {
    attachTo: document.body,
    props: {
      room,
      roomId: room.id,
      messages,
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      isStaff: false,
      directoryItems: directory,
      mentionGroups: [{ id: 'g1', room: 'r1', tag: 'autokar-1', members: ['u-2', 'u-3'] }],
      fileUrlResolver: () => '',
    },
    global: { plugins: [Quasar, i18n], stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } } },
  })

const mountList = (rooms: ChatRoom[]) =>
  mount(ChatListPanel, {
    attachTo: document.body,
    props: { rooms, currentUserId: 'u-me' },
    global: { plugins: [Quasar, i18n] },
  })

afterEach(() => {
  document.body.innerHTML = ''
})

describe('awatary użytkowników w czacie (issue #370)', () => {
  it('lista czatów: wiersz 1-na-1 pokazuje awatar rozmówcy, grupa zostaje przy inicjałach', async () => {
    const wrapper = mountList([dmRoom, groupRoom])
    await flushPromises()

    const dmRow = wrapper.get('[data-testid="chat-room-r-dm"]')
    expect(dmRow.find('.user-avatar img').attributes('src')).toMatch(DATA_URI)
    const groupRow = wrapper.get('[data-testid="chat-room-r1"]')
    expect(groupRow.find('.user-avatar').exists()).toBe(false)
    expect(groupRow.find('.chat-room-avatar').text()).not.toBe('')
  })

  it('podpowiedź @ pokazuje awatar przy osobie, nie przy „wszyscy” ani grupie', async () => {
    const wrapper = mountPanel(groupRoom)
    await flushPromises()
    await wrapper.get('[data-testid="chat-composer-input"]').setValue('@')
    await flushPromises()

    const menu = wrapper.get('[data-testid="chat-mention-menu"]')
    expect(menu.findAll('.chat-mention-menu-item').length).toBe(4)
    const avatars = menu.findAll('.user-avatar img')
    expect(avatars.length).toBe(2)
    for (const img of avatars) expect(img.attributes('src')).toMatch(DATA_URI)
  })

  it('nad wiadomością osoby jest jej awatar obok imienia', async () => {
    const wrapper = mountPanel(groupRoom, [msg({ author: 'u-2', authorName: 'Anna N.' })])
    await flushPromises()

    const author = wrapper.get('.chat-msg-author')
    expect(author.text()).toContain('Anna N.')
    expect(author.find('.user-avatar img').attributes('src')).toMatch(DATA_URI)
  })

  it('wiadomość bez autora (systemowa) nie dostaje awatara', async () => {
    const wrapper = mountPanel(groupRoom, [msg({ author: '', authorName: 'System' })])
    await flushPromises()

    expect(wrapper.find('.chat-msg-author .user-avatar').exists()).toBe(false)
  })

  it('nagłówek rozmowy 1-na-1 pokazuje awatar rozmówcy', async () => {
    const wrapper = mountPanel(dmRoom)
    await flushPromises()

    const avatar = wrapper.get('.chat-room-header [data-testid="chat-room-header-avatar"] img')
    expect(avatar.attributes('src')).toMatch(DATA_URI)
  })

  it('nagłówek pokoju grupowego nie pokazuje awatara osoby', async () => {
    const wrapper = mountPanel(groupRoom)
    await flushPromises()

    expect(wrapper.find('[data-testid="chat-room-header-avatar"]').exists()).toBe(false)
  })
})

describe('awatary w oknie informacji o pokoju i w wyborze rozmowy (issue #370)', () => {
  it('lista uczestników pokazuje awatar każdej osoby (bez zmiany awatara)', async () => {
    mount(ChatRoomInfoDialog, {
      attachTo: document.body,
      props: {
        modelValue: true,
        room: groupRoom,
        currentUserId: 'u-me',
        directoryItems: directory,
        messageAuthors: [{ userId: 'u-2', displayName: 'Anna N.' }],
      },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()

    const row = document.body.querySelector('[data-testid="chat-info-dm-u-2"]')?.closest('.q-item')
    expect(row).toBeTruthy()
    expect(row!.querySelector('.user-avatar img')?.getAttribute('src')).toMatch(DATA_URI)
    // Awatar nie jest przyciskiem: brak akcji zmiany ani resetu (issue #370).
    expect(row!.querySelector('.user-avatar')?.closest('button, [role="button"]')).toBeNull()
  })

  it('okno informacji o rozmowie 1-na-1 pokazuje awatar rozmówcy w nagłówku', async () => {
    mount(ChatRoomInfoDialog, {
      attachTo: document.body,
      props: { modelValue: true, room: dmRoom, currentUserId: 'u-me', directoryItems: directory },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()

    const src = document.body.querySelector('[data-testid="chat-info-avatar"] img')?.getAttribute('src')
    expect(src).toMatch(DATA_URI)
  })

  it('lista nowej rozmowy pokazuje awatar każdej osoby', async () => {
    mount(ChatNewDirectDialog, {
      attachTo: document.body,
      props: { modelValue: true, items: directory, currentUserId: 'u-me' },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()

    const row = document.body.querySelector('[data-testid="chat-directory-u-2"]')
    expect(row?.querySelector('.user-avatar img')?.getAttribute('src')).toMatch(DATA_URI)
  })
})

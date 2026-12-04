import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const room: ChatRoom = {
  id: 'r-g1',
  pilgrimage: 'pg1',
  group: 'g1',
  roomType: 'group',
  dmParticipants: [],
  name: 'Grupa Biała',
}

const base = {
  room: 'r-g1',
  author: 'u-anna',
  authorName: 'Anna N.',
  type: 'text' as const,
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  group: 'g1',
  dmParticipants: [],
  mentions: [],
  created: '2026-08-15T10:00:00Z',
}

const mountPanel = (
  messages: ChatMessage[],
  e2eeState?: 'ready' | 'waiting' | 'offline_no_key' | 'no_access',
) =>
  mount(ChatRoomPanel, {
    props: {
      room,
      roomId: 'r-g1',
      messages,
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      e2eeState,
      fileUrlResolver: (m, f) => `/api/files/chat_messages/${m.id}/${f}`,
    },
    global: {
      plugins: [Quasar, i18n],
      stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
    },
  })

describe('ChatRoomPanel - szyfrowanie end-to-end (ADR-0060)', () => {
  it('bez stanu E2E nie pokazuje paska', async () => {
    const wrapper = mountPanel([])
    await flushPromises()
    expect(wrapper.find('[data-testid="chat-e2ee-note"]').exists()).toBe(false)
  })

  it.each([
    ['ready', 'Szyfrowane end-to-end'],
    ['waiting', 'Czekam na klucz'],
    ['offline_no_key', 'Brak sieci i klucza'],
    ['no_access', 'Nie jesteś członkiem tego pokoju'],
  ] as const)('stan %s: pasek mówi prawdę o powodzie', async (state, text) => {
    const wrapper = mountPanel([], state)
    await flushPromises()
    expect(wrapper.get('[data-testid="chat-e2ee-note"]').text()).toContain(text)
  })

  it('wiadomość z szyfrogramem bez odszyfrowanej treści jest oznaczona jako zablokowana', async () => {
    const wrapper = mountPanel(
      [{ ...base, id: 'm-enc', body: '', ciphertext: 'ZnVsbA==', iv: 'aXY=', keyVersion: 1 }],
      'waiting',
    )
    await flushPromises()
    expect(wrapper.get('[data-testid="chat-msg-locked"]').text()).toContain('Brak klucza do tej wiadomości')
  })

  it('stara wiadomość jawna (keyVersion 0) ma etykietę „Sprzed szyfrowania"', async () => {
    const wrapper = mountPanel([{ ...base, id: 'm-old', body: 'Dawna wiadomość', keyVersion: 0 }], 'ready')
    await flushPromises()
    expect(wrapper.get('[data-testid="chat-msg-legacy"]').text()).toContain('Sprzed szyfrowania')
    expect(wrapper.find('[data-testid="chat-msg-locked"]').exists()).toBe(false)
  })

  it('odszyfrowana wiadomość nie jest oznaczana ani jako zablokowana, ani jako stara', async () => {
    const wrapper = mountPanel(
      [
        {
          ...base,
          id: 'm-ok',
          body: 'Jawna po odszyfrowaniu',
          ciphertext: 'ZnVsbA==',
          iv: 'aXY=',
          keyVersion: 1,
        },
      ],
      'ready',
    )
    await flushPromises()
    expect(wrapper.find('[data-testid="chat-msg-locked"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-msg-legacy"]').exists()).toBe(false)
  })
})

describe('ChatRoomPanel - przypięcie zaszyfrowanej wiadomości (ADR-0060)', () => {
  it('nie wstawia odszyfrowanej treści do przypięcia (przypięcia są jawne dla serwera)', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room,
        roomId: 'r-g1',
        messages: [
          { ...base, id: 'm-enc', body: 'TEST-E2E-PIN', ciphertext: 'ZnVsbA==', iv: 'aXY=', keyVersion: 1 },
        ],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: true,
        e2eeState: 'ready',
        fileUrlResolver: (m: ChatMessage, f: string) => `/api/files/chat_messages/${m.id}/${f}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()
    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="chat-action-pin"]').trigger('click')
    await flushPromises()

    const input = document.body.querySelector<HTMLTextAreaElement>('[data-testid="chat-pin-body-input"]')
    expect(input).not.toBeNull()
    expect(input!.value).not.toContain('TEST-E2E-PIN')
    wrapper.unmount()
  })
})

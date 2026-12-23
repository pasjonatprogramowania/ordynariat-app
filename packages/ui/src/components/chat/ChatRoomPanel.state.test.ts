import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

// #763: przy wiadomości widać, czy jest wysyłana, czeka na zasięg, czy trzeba ją ponowić.
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })
const room: ChatRoom = {
  id: 'r1',
  pilgrimage: 'pg1',
  group: 'g1',
  roomType: 'group',
  dmParticipants: [],
  name: 'Grupa Biała',
}

type State = 'sending' | 'sent' | 'queued' | 'failed'

const mountWith = (state: State | undefined, over: Partial<ChatMessage> = {}) =>
  mount(ChatRoomPanel, {
    props: {
      room,
      roomId: 'r1',
      messages: [
        {
          id: 'tmp_1',
          room: 'r1',
          author: 'u-me',
          body: 'Zbiórka o 7:00',
          type: 'text',
          attachments: [],
          linkUrls: [],
          pilgrimage: 'pg1',
          group: 'g1',
          dmParticipants: [],
          mentions: [],
          created: '2026-08-15T10:00:00Z',
          _state: state,
          ...over,
        } as ChatMessage & { _state?: State },
      ],
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      fileUrlResolver: () => '',
    },
    global: {
      plugins: [Quasar, i18n],
      stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
    },
  })

describe('ChatRoomPanel: stan wysłania wiadomości', () => {
  it.each([
    ['sending', 'Wysyłanie…'],
    ['queued', 'Czeka na zasięg – wyśle się sama'],
    ['failed', 'Nie wysłano'],
  ] as const)('%s: „%s"', (state, text) => {
    expect(mountWith(state).get('[data-testid="chat-msg-state"]').text()).toContain(text)
  })

  it.each([['sent'], [undefined]] as const)('stan %s: tylko godzina', (state) => {
    const wrapper = mountWith(state)
    expect(wrapper.find('[data-testid="chat-msg-state"]').exists()).toBe(false)
    expect(wrapper.get('.chat-msg-footer').text()).toMatch(/\d{1,2}:\d{2}/)
  })

  it('„Ponów" jest tylko przy nieudanej wiadomości i podaje jej id', async () => {
    expect(mountWith('queued').find('[data-testid="chat-msg-retry"]').exists()).toBe(false)
    const wrapper = mountWith('failed')
    await wrapper.get('[data-testid="chat-msg-retry"]').trigger('click')
    expect(wrapper.emitted('retryMessage')).toEqual([['tmp_1']])
  })

  describe('lista kurczy się, bo nad czatem pojawił się baner', () => {
    afterEach(() => vi.unstubAllGlobals())

    /** Lista 1000 px wysokości: `scrollTop` przed zmianą i po zmianie widocznej części z 500 na 400 px. */
    const shrinkFrom = async (scrollTop: number): Promise<number> => {
      let resized = (): void => {}
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resized = callback
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      )
      const wrapper = mountWith('failed')
      await nextTick()
      const list = wrapper.get('.chat-room-messages').element
      let height = 500
      Object.defineProperty(list, 'scrollHeight', { value: 1000 })
      Object.defineProperty(list, 'clientHeight', { get: () => height })
      resized()
      list.scrollTop = scrollTop
      height = 400
      resized()
      return list.scrollTop
    }

    it('na dole listy ostatnia wiadomość zostaje widoczna', async () => {
      expect(await shrinkFrom(500)).toBe(1000)
    })

    it('czytanie starszych wiadomości nie jest przerywane', async () => {
      expect(await shrinkFrom(100)).toBe(100)
    })
  })
})

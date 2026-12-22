import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

// #715: podmiana listy (dociąg, odświeżenie) nie może przewijać czytelnika starszych wiadomości.
// happy-dom nie liczy układu, więc wysokość listy i widoku podajemy w teście.
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const room: ChatRoom = {
  id: 'r-g1',
  pilgrimage: 'pg1',
  group: 'g1',
  roomType: 'group',
  dmParticipants: [],
  name: 'Grupa Biała',
  lastMessageAt: '2026-08-15T12:00:00Z',
}

const msg = (id: string, author: string, created: string): ChatMessage => ({
  id,
  room: 'r-g1',
  author,
  authorName: author,
  body: id,
  type: 'text',
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  group: 'g1',
  dmParticipants: [],
  mentions: [],
  created,
})

const initial = [msg('m1', 'u-anna', '2026-08-15T07:00:00Z'), msg('m2', 'u-anna', '2026-08-15T12:00:00Z')]
const newer = msg('m3', 'u-anna', '2026-08-15T13:00:00Z')
const own = msg('m4', 'u-me', '2026-08-15T14:00:00Z')

const mountPanel = () =>
  mount(ChatRoomPanel, {
    attachTo: document.body,
    props: {
      room,
      roomId: 'r-g1',
      messages: initial,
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

/** Lista 5000 px w oknie 600 px: 100 px od góry to daleko od dołu, 4400 px to sam dół. */
const prepareContainer = (wrapper: ReturnType<typeof mountPanel>): HTMLElement => {
  const el = wrapper.get('.chat-room-messages').element as HTMLElement
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 5000 })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 600 })
  return el
}

describe('ChatRoomPanel: przewijanie przy podmianie listy (#715)', () => {
  it('czytelnik wyżej zostaje na miejscu przy identycznej liście i przy nowej obcej wiadomości', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const el = prepareContainer(wrapper)
    el.scrollTop = 100

    await wrapper.setProps({ messages: [...initial] })
    await flushPromises()
    expect(el.scrollTop).toBe(100)

    await wrapper.setProps({ messages: [...initial, newer] })
    await flushPromises()
    expect(el.scrollTop).toBe(100)

    wrapper.unmount()
  })

  it('czytelnik przy dole podąża za nową wiadomością', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const el = prepareContainer(wrapper)
    el.scrollTop = 4400

    await wrapper.setProps({ messages: [...initial, newer] })
    await flushPromises()
    expect(el.scrollTop).toBe(5000)

    wrapper.unmount()
  })

  it('własna wysłana wiadomość przewija do dołu mimo pozycji wyżej', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const el = prepareContainer(wrapper)
    el.scrollTop = 100

    await wrapper.setProps({ messages: [...initial, own] })
    await flushPromises()
    expect(el.scrollTop).toBe(5000)

    wrapper.unmount()
  })
})

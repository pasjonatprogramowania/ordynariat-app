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

const messages: ChatMessage[] = [
  {
    id: 'm-copy',
    room: 'r-g1',
    author: 'u-anna',
    authorName: 'Anna N.',
    body: 'Zbiórka o 8:00 przed kościołem',
    type: 'text',
    attachments: [],
    linkUrls: [],
    pilgrimage: 'pg1',
    group: 'g1',
    dmParticipants: [],
    mentions: [],
    created: '2026-08-15T10:00:00Z',
  },
]

const mountPanel = (canPublishNews: boolean) =>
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
      isStaff: true,
      canPublishNews,
      fileUrlResolver: (m, f) => `/api/files/chat_messages/${m.id}/${f}`,
    },
    global: {
      plugins: [Quasar, i18n],
      stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
    },
  })

describe('ChatRoomPanel - integracja z aktualnościami', () => {
  it('sztab widzi kopiowanie i publikację jako aktualność', async () => {
    const wrapper = mountPanel(true)
    await flushPromises()
    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')

    expect(wrapper.find('[data-testid="reaction-copy-btn"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reaction-publish-news-btn"]').exists()).toBe(true)

    await wrapper.get('[data-testid="reaction-publish-news-btn"]').trigger('click')
    const events = wrapper.emitted('publishNews')
    expect(events).toBeTruthy()
    expect(events?.[0]?.[0]).toEqual({
      title: 'Zbiórka o 8:00 przed kościołem',
      body: 'Zbiórka o 8:00 przed kościołem',
    })
    wrapper.unmount()
  })

  it('bez uprawnienia nie ma publikacji jako aktualność, kopiowanie zostaje', async () => {
    const wrapper = mountPanel(false)
    await flushPromises()
    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')

    expect(wrapper.find('[data-testid="reaction-publish-news-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="reaction-copy-btn"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

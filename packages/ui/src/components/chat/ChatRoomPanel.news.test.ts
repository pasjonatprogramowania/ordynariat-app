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

describe('ChatRoomPanel - pasek akcji wiadomosci', () => {
  it('3 kropki otwieraja pasek akcji na dole czatu', async () => {
    const wrapper = mountPanel(true)
    await flushPromises()

    expect(wrapper.find('[data-testid="chat-actions-bar"]').exists()).toBe(false)

    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')
    await flushPromises()

    const bar = wrapper.get('[data-testid="chat-actions-bar"]')
    expect(bar.text()).toContain('Zbiórka o 8:00 przed kościołem')
    expect(wrapper.find('[data-testid="chat-action-copy"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-action-reply"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-action-pin"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('popup emoji zostaje nad wiadomoscia', async () => {
    const wrapper = mountPanel(true)
    await flushPromises()

    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('publikacja jako aktualnosc wymaga potwierdzenia i pozwala poprawic tresc', async () => {
    const wrapper = mountPanel(true)
    await flushPromises()

    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="chat-action-publish-news"]').trigger('click')
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="chat-publish-news-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Opublikuj jako aktualność')

    const titleInput = dialog?.querySelector('input')
    expect(titleInput).not.toBeNull()
    const bodyInput = dialog?.querySelector('textarea')
    expect(bodyInput).not.toBeNull()
    expect(bodyInput?.value).toContain('Zbiórka o 8:00')

    const confirm = dialog?.querySelector('[data-testid="chat-publish-news-confirm"]')
    expect(confirm).not.toBeNull()
    ;(confirm as HTMLElement).click()
    await flushPromises()

    const events = wrapper.emitted('publishNews')
    expect(events).toBeTruthy()
    expect(events?.[0]?.[0]).toEqual({
      title: 'Zbiórka o 8:00 przed kościołem',
      body: 'Zbiórka o 8:00 przed kościołem',
    })
    wrapper.unmount()
  })

  it('bez uprawnienia nie ma publikacji jako aktualnosc', async () => {
    const wrapper = mountPanel(false)
    await flushPromises()

    await wrapper.get('[data-testid="chat-msg-more-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="chat-action-copy"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-action-publish-news"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@ordynariat/shared'
import ChatMessageActionsBar from './ChatMessageActionsBar.vue'

const message: ChatMessage = {
  id: 'm1',
  room: 'r1',
  author: 'u1',
  authorName: 'Jan Testowy',
  body: 'Treść wiadomości',
  type: 'text',
  attachments: [],
  linkUrls: [],
  dmParticipants: [],
  mentions: [],
  pilgrimage: 'p1',
}

const mountBar = (patch: Partial<ChatMessage> = {}, staff = true) =>
  mount(ChatMessageActionsBar, {
    props: {
      message: { ...message, ...patch },
      canPin: staff,
      canPublishNews: true,
      canDelete: staff,
    },
    global: { plugins: [Quasar] },
  })

describe('ChatMessageActionsBar', () => {
  it('sztab widzi wszystkie akcje w pasku dolnym', () => {
    const wrapper = mountBar()
    const bar = wrapper.get('[data-testid="chat-actions-bar"]')
    expect(bar.attributes('role')).toBe('toolbar')
    expect(bar.findAll('.chat-action-btn')).toHaveLength(6)
    const publish = wrapper.get('[data-testid="chat-action-publish-news"]')
    expect(publish.text()).toContain('Aktualność')
    expect(publish.attributes('aria-label')).toContain('Opublikuj jako aktualność')
    wrapper.unmount()
  })

  it('uczestnik bez uprawnień nie widzi przypięcia, publikacji ani usunięcia', () => {
    const wrapper = mountBar({}, false)
    expect(wrapper.find('[data-testid="chat-action-pin"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-action-delete"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-action-reply"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('wiadomość bez treści nie pokazuje kopiowania ani publikacji', () => {
    const wrapper = mountBar({ body: '' })
    expect(wrapper.find('[data-testid="chat-action-copy"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-action-publish-news"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

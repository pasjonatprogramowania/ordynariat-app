import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatDirectoryEntry, ChatMentionGroup, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

// ADR-0063: grupy wzmianek w kompozytorze i ich zarządzanie przez sztab.
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const room: ChatRoom = {
  id: 'r1',
  pilgrimage: 'pg1',
  roomType: 'pilgrimage',
  dmParticipants: [],
  name: 'Pielgrzymka',
}
const directory: ChatDirectoryEntry[] = [
  { userId: 'u2', displayName: 'Anna N.', roleLabel: 'Uczestnik', isStaff: false },
  { userId: 'u3', displayName: 'Jan K.', roleLabel: 'Uczestnik', isStaff: false },
]
const groups: ChatMentionGroup[] = [{ id: 'g1', room: 'r1', tag: 'autokar-1', members: ['u2', 'u3'] }]

/** Zamontowane panele: odmontowujemy je po każdym teście (patrz afterEach). */
const mounted: Array<{ unmount: () => void }> = []

const mountPanel = (isStaff = false) => {
  const wrapper = mount(ChatRoomPanel, {
    attachTo: document.body,
    props: {
      room,
      roomId: 'r1',
      messages: [],
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      isStaff,
      directoryItems: directory,
      mentionGroups: groups,
      fileUrlResolver: () => '',
    },
    global: { plugins: [Quasar, i18n], stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } } },
  })
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  // Quasar planuje timery przejść i pozycjonowania menu (setTimeout), których odmontowanie
  // nie zawsze czyści. Fake timery pozwalają dokończyć je przed końcem testu, zanim jsdom zniknie;
  // inaczej odpalają się po teardownie i rzucają `ReferenceError: document is not defined`.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('ChatRoomPanel - grupy wzmianek (ADR-0063)', () => {
  it('podpowiada grupę po @ i wysyła jej członków w mentions', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const input = wrapper.get('[data-testid="chat-composer-input"]')
    await input.setValue('@auto')
    await flushPromises()
    const menu = wrapper.get('[data-testid="chat-mention-menu"]')
    expect(menu.text()).toContain('@autokar-1')
    expect(menu.text()).toContain('2')
    await menu.get('button').trigger('click')
    await wrapper.get('[data-testid="chat-composer-input"]').setValue('@autokar-1 zbiórka o 7')
    await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
    await flushPromises()
    const sent = wrapper.emitted('sendText')?.[0]?.[0] as { mentions: string[] }
    expect(sent.mentions.sort()).toEqual(['u2', 'u3'])
  })

  it('zwykły uczestnik nie widzi zarządzania grupami', async () => {
    const wrapper = mountPanel(false)
    await flushPromises()
    await wrapper.get('[data-testid="chat-room-actions-btn"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="chat-room-mention-groups"]')).toBeNull()
  })

  it('sztab tworzy i usuwa grupę', async () => {
    const wrapper = mountPanel(true)
    await flushPromises()
    await wrapper.get('[data-testid="chat-room-actions-btn"]').trigger('click')
    await flushPromises()
    document.body.querySelector<HTMLElement>('[data-testid="chat-room-mention-groups"]')!.click()
    await flushPromises()
    const del = document.body.querySelector<HTMLElement>('[data-testid="mention-group-delete-g1"]')
    expect(del).not.toBeNull()
    del!.click()
    await flushPromises()
    expect(wrapper.emitted('deleteMentionGroup')).toEqual([['g1']])

    const tag = document.body.querySelector<HTMLInputElement>('input[data-testid="mention-group-tag"]')!
    tag.value = 'Autokar 2'
    tag.dispatchEvent(new Event('input'))
    await flushPromises()
    // Etykieta jest normalizowana do tagu [a-z0-9-].
    document.body.querySelector<HTMLElement>('[data-testid="mention-group-member-u2"]')!.click()
    await flushPromises()
    document.body.querySelector<HTMLElement>('[data-testid="mention-group-save"]')!.click()
    await flushPromises()
    expect(wrapper.emitted('createMentionGroup')).toEqual([[{ tag: 'autokar-2', members: ['u2'] }]])
  })
})

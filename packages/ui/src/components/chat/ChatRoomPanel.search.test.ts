import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import ChatRoomPanel from './ChatRoomPanel.vue'

// ADR-0063 pkt 2: wyszukiwanie w pokoju po odszyfrowanych wiadomościach (tylko u klienta).
const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })
const room: ChatRoom = { id: 'r1', pilgrimage: 'pg1', roomType: 'pilgrimage', dmParticipants: [], name: 'P' }
const msg = (id: string, body: string, created: string): ChatMessage => ({
  id,
  room: 'r1',
  author: 'u2',
  authorName: 'Anna N.',
  body,
  type: 'text',
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  dmParticipants: [],
  mentions: [],
  created,
})
const messages = [
  msg('m1', 'Zbiórka przy bramie', '2026-08-15T07:00:00Z'),
  msg('m2', 'Obiad o 13', '2026-08-15T12:00:00Z'),
]

const mountPanel = (canLoadOlder = false) =>
  mount(ChatRoomPanel, {
    attachTo: document.body,
    props: {
      room,
      roomId: 'r1',
      messages,
      reactionsByMessage: {},
      polls: {},
      votesByPoll: {},
      pins: [],
      currentUserId: 'u-me',
      isStaff: false,
      canLoadOlder,
      fileUrlResolver: () => '',
    },
    global: { plugins: [Quasar, i18n], stubs: { QPage: { template: '<div><slot /></div>' } } },
  })

const openSearch = async (w: ReturnType<typeof mountPanel>) => {
  await w.get('[data-testid="chat-room-actions-btn"]').trigger('click')
  await flushPromises()
  document.body.querySelector<HTMLElement>('[data-testid="chat-room-search"]')!.click()
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ChatRoomPanel - wyszukiwanie (ADR-0063)', () => {
  it('znajduje bez diakrytyków i po kliknięciu podświetla wiadomość', async () => {
    const w = mountPanel()
    await flushPromises()
    await openSearch(w)
    await w.get('input[data-testid="chat-search-input"]').setValue('zbiorka')
    await flushPromises()
    const hit = w.get('[data-testid="chat-search-result-m1"]')
    expect(hit.text()).toContain('Zbiórka przy bramie')
    expect(w.find('[data-testid="chat-search-result-m2"]').exists()).toBe(false)
    await hit.trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="chat-msg-m1"]').element.closest('.chat-msg-row--highlight')).not.toBeNull()
    expect(w.find('input[data-testid="chat-search-input"]').exists()).toBe(false)
  })

  it('pusty wynik mówi o tym wprost; „Szukaj we wcześniejszych” prosi o starsze strony', async () => {
    const w = mountPanel(true)
    await flushPromises()
    await openSearch(w)
    await w.get('input[data-testid="chat-search-input"]').setValue('nieistnieje')
    await flushPromises()
    expect(w.get('[data-testid="chat-search-empty"]').text()).toContain('Brak wyników')
    await w.get('[data-testid="chat-search-older"]').trigger('click')
    expect(w.emitted('loadOlder')).toHaveLength(1)
  })

  it('bez starszych stron nie ma przycisku „wcześniejsze”', async () => {
    const w = mountPanel(false)
    await flushPromises()
    await openSearch(w)
    expect(w.find('[data-testid="chat-search-older"]').exists()).toBe(false)
  })
})

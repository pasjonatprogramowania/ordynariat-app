import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, vi } from 'vitest'
import { decryptAttachment, encryptAttachment } from '@ordynariat/api-client'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'
import { createChatFileDecryptor, type ChatFileDecryptor } from '../../composables/useChatFileDecryptor.js'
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
  fileDecryptor?: ChatFileDecryptor,
  extraProps: Record<string, unknown> = {},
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
      fileDecryptor,
      fileUrlResolver: (m, f) => `/api/files/chat_messages/${m.id}/${f}`,
      ...extraProps,
    },
    global: {
      plugins: [Quasar, i18n],
      stubs: {
        QPage: { template: '<div class="q-page"><slot /></div>' },
        // Menu pokoju bez teleportu: pozycje są w drzewie od razu, bez animacji otwierania.
        QMenu: { template: '<div><slot /></div>' },
      },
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

  it('needs_recovery: pasek z akcjami przywrócenia i resetu zamiast mylącego „czekam na klucz"', async () => {
    const wrapper = mountPanel([], 'waiting', undefined, { e2eeNeedsRecovery: true })
    await flushPromises()

    const banner = wrapper.get('[data-testid="e2ee-recovery-banner"]')
    expect(banner.text()).toContain('Historia szyfrowana jest niedostępna na tym urządzeniu')
    const recover = wrapper.get('[data-testid="e2ee-recover-open"]')
    const reset = wrapper.get('[data-testid="e2ee-reset-open"]')
    expect(recover.attributes('style')).toContain('44px')
    expect(reset.attributes('style')).toContain('44px')
    expect(wrapper.find('[data-testid="chat-e2ee-note"]').exists()).toBe(false)

    await recover.trigger('click')
    await reset.trigger('click')
    expect(wrapper.emitted('e2eeRecover')).toHaveLength(1)
    expect(wrapper.emitted('e2eeReset')).toHaveLength(1)
  })

  it('bez needs_recovery pasek przywracania się nie pokazuje', async () => {
    const wrapper = mountPanel([], 'waiting')
    await flushPromises()
    expect(wrapper.find('[data-testid="e2ee-recovery-banner"]').exists()).toBe(false)
  })

  it('menu pokoju: reset kodu tylko przy gotowym E2E, klik emituje e2eeReset', async () => {
    const ready = mountPanel([], 'ready')
    await flushPromises()
    const actions = ready.get('[data-testid="chat-room-actions-btn"]')
    expect(actions.attributes('style')).toContain('44px')
    const reset = ready.get('[data-testid="chat-room-e2ee-reset"]')
    expect(reset.attributes('style')).toContain('44px')
    await reset.trigger('click')
    expect(ready.emitted('e2eeReset')).toHaveLength(1)
    ready.unmount()

    const waiting = mountPanel([], 'waiting')
    await flushPromises()
    expect(waiting.find('[data-testid="chat-room-e2ee-reset"]').exists()).toBe(false)
    waiting.unmount()

    const needsRecovery = mountPanel([], 'ready', undefined, { e2eeNeedsRecovery: true })
    await flushPromises()
    expect(needsRecovery.find('[data-testid="chat-room-e2ee-reset"]').exists()).toBe(false)
    needsRecovery.unmount()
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

  it('zakładka Media: otwarcie zdjęcia E2E pobiera pełny plik (dekoder przekazany do zakładki)', async () => {
    const { meta, blobs } = await encryptAttachment(new Blob(['IMG'], { type: 'image/png' }), {
      index: 0,
      name: 'foto.png',
      thumb: new Blob(['TH'], { type: 'image/webp' }),
    })
    const stored = blobs.map((b) => `${b.name.replace('.bin', '')}_abcdefghij.bin`)
    const byName = new Map(stored.map((n, i) => [n, blobs[i]!.blob]))
    const fetchImpl = vi.fn(async (url: string) => new Response(byName.get(url.split('/').at(-1)!)!))
    const fileDecryptor = createChatFileDecryptor({
      fileUrl: (_m, f) => `/api/files/chat_messages/m-img/${f}`,
      decrypt: decryptAttachment,
      fetchImpl,
    })
    let n = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const msg: ChatMessage = {
      ...base,
      id: 'm-img',
      body: '',
      type: 'file',
      attachments: stored,
      encryptedFiles: [meta],
    }
    const wrapper = mountPanel([msg], 'ready', fileDecryptor)
    const settle = async () => {
      for (let i = 0; i < 20; i++) {
        await flushPromises()
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    await settle()
    const mediaTab = wrapper.findAll('.q-tab').find((t) => t.text().includes('Media'))
    await mediaTab!.trigger('click')
    await settle()
    await wrapper.get('[data-testid="chat-media-tile-image"]').trigger('click')
    await settle()
    expect(fetchImpl.mock.calls.map((c) => String(c[0]).split('/').at(-1))).toContain('file0_abcdefghij.bin')
    vi.restoreAllMocks()
    wrapper.unmount()
  })
})

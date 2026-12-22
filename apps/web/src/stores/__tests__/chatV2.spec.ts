import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as chatCacheMocks from '@/features/chat/cache'
import { useChatStore } from '../chat'
import { useGroupFeaturesStore } from '../groupFeatures'

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  pollsCreate: vi.fn(),
  sendPollMessage: vi.fn(),
  prepareRoom: vi.fn(async (_room: string) => ({ state: 'ready' as const, version: 1 })),
  init: vi.fn(async () => 'ready' as const),
  enqueue: vi.fn(async () => ({ id: 'q1' })),
  flush: vi.fn(async () => undefined),
  mgList: vi.fn(async (_room: string) => ({
    ok: true as boolean,
    data: [{ id: 'g1', room: 'r-g1', tag: 'autokar-1', members: ['u2'] }],
  })),
  mgCreate: vi.fn(async (i: { room: string; tag: string; members: string[] }) => ({
    ok: true as boolean,
    data: { id: 'g2', ...i },
  })),
  mgRemove: vi.fn(async (_id: string) => ({ ok: true as boolean, data: undefined })),
  messagesRemove: vi.fn(async (_id: string) => ({ ok: true as boolean, data: undefined })),
  roomsList: vi.fn(async () => ({
    ok: true,
    data: [
      {
        id: 'r-g1',
        pilgrimage: 'pg1',
        group: 'g1',
        roomType: 'group',
        dmParticipants: [],
        name: 'Grupa Biała',
        lastMessageAt: '2026-08-15T10:00:00Z',
      },
      {
        id: 'r-dm1',
        pilgrimage: 'pg1',
        roomType: 'direct',
        dmParticipants: ['u1', 'u2'],
        dmLabels: { u1: 'Jan K.', u2: 'Anna N.' },
        name: 'Jan K. / Anna N.',
        lastMessageAt: '2026-08-15T11:00:00Z',
      },
    ],
  })),
  messagesList: vi.fn(async () => ({
    ok: true,
    data: {
      page: 1,
      perPage: 30,
      totalItems: 1,
      totalPages: 1,
      items: [
        {
          id: 'm1',
          room: 'r-g1',
          author: 'u2',
          authorName: 'Anna N.',
          body: '@all Uwaga!',
          type: 'text',
          attachments: [],
          linkUrls: [],
          pilgrimage: 'pg1',
          group: 'g1',
          dmParticipants: [],
          mentions: ['all'],
          created: '2026-08-15T12:00:00Z',
        },
      ],
    },
  })),
  sendText: vi.fn(async (p: Record<string, unknown>) => ({
    ok: true,
    data: {
      id: 'm2',
      room: String(p.room),
      author: 'u1',
      authorName: 'Jan K.',
      body: String(p.body),
      type: 'text',
      attachments: [],
      linkUrls: [],
      pilgrimage: 'pg1',
      group: 'g1',
      dmParticipants: [],
      replyTo: p.replyTo,
      mentions: p.mentions || [],
      created: '2026-08-15T12:05:00Z',
    },
  })),
  pinsList: vi.fn(async () => ({
    ok: true,
    data: [
      {
        id: 'pin1',
        room: 'r-g1',
        pilgrimage: 'pg1',
        group: 'g1',
        dmParticipants: [],
        kind: 'announcement',
        title: 'Zbiórka',
        body: 'O 7:00 na placu',
        author: 'u2',
        authorName: 'Anna N.',
        expiresAt: '2099-01-01T00:00:00Z',
      },
    ],
  })),
  pinsCreate: vi.fn(async () => ({
    ok: true,
    data: {
      id: 'pin2',
      room: 'r-g1',
      pilgrimage: 'pg1',
      dmParticipants: [],
      kind: 'reminder',
      body: 'Modlitwa wieczorna',
      author: 'u1',
      authorName: 'Jan K.',
    },
  })),
  pinsRemove: vi.fn(async () => ({ ok: true, data: undefined })),
  prefsList: vi.fn(async () => ({
    ok: true,
    data: [{ id: 'pref1', room: 'r-g1', user: 'u1', muted: true }],
  })),
  prefsSetMuted: vi.fn(async (roomId: string, userId: string, muted: boolean) => ({
    ok: true,
    data: { id: 'pref1', room: roomId, user: userId, muted },
  })),
  dirList: vi.fn(async () => ({
    ok: true,
    data: {
      items: [
        {
          userId: 'u2',
          displayName: 'Anna N.',
          roleLabel: 'Przewodnik',
          groupId: 'g1',
          groupName: 'Grupa Biała',
          isStaff: true,
          contactPhone: '+48500111222',
        },
      ],
      pilgrimagePhone: '+48500999888',
      groupPhones: { g1: '+48500777666' },
    },
  })),
  openDirect: vi.fn(async () => ({
    ok: true,
    data: {
      id: 'r-dm1',
      pilgrimage: 'pg1',
      roomType: 'direct',
      dmParticipants: ['u1', 'u2'],
      dmLabels: { u1: 'Jan K.', u2: 'Anna N.' },
      name: 'Jan K. / Anna N.',
    },
  })),
  shareHistory: vi.fn(async () => ({
    ok: true,
    data: { ok: true, messageId: 'm-sys', count: 1 },
  })),
  roomGet: vi.fn(async (id: string) => ({
    ok: true,
    data: {
      id,
      pilgrimage: 'pg1',
      group: 'g1',
      roomType: 'group',
      dmParticipants: [],
      name: 'Grupa Biała',
      lastMessageAt: '2026-08-15T10:00:00Z',
    },
  })),
  sendWithFiles: vi.fn(async (p: Record<string, unknown>) => ({
    ok: true,
    data: {
      id: 'm3',
      room: String(p.room),
      author: 'u1',
      authorName: 'Jan K.',
      body: String(p.body || ''),
      type: String(p.type || 'file'),
      attachments: ['regulamin_1234567890.pdf'],
      linkUrls: [],
      pilgrimage: 'pg1',
      group: 'g1',
      dmParticipants: [],
      mentions: p.mentions || [],
      created: '2026-08-15T12:10:00Z',
    },
  })),
}))

vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()

  /** Pliki przekazane do `encrypt` (ADR-0062), w kolejności wywołań. */
  const encryptedFiles: unknown[][] = ((globalThis as { __encryptedFiles?: unknown[][] }).__encryptedFiles ??=
    [])
  /** Silnik E2E z atrapą kryptografii (ADR-0060): szyfrogram = `enc:` + tekst, bez sieci i IndexedDB. */
  class FakeE2ee {
    init = () => mocks.init()
    prepareRoom = (room: string) => mocks.prepareRoom(room)
    encrypt = async (_room: string, text: string, files: unknown[] = []) => {
      encryptedFiles.push(files)
      return { ciphertext: `enc:${text}`, iv: 'iv', keyVersion: 1 }
    }
    decrypt = async (_room: string, m: { ciphertext?: string; body?: string }) =>
      m.ciphertext === 'nokey' ? '' : m.ciphertext ? m.ciphertext.replace(/^enc:/, '') : (m.body ?? '')
    decryptContent = async (room: string, m: { ciphertext?: string; body?: string }) => ({
      text: await this.decrypt(room, m),
      files: [],
    })
  }
  return {
    ...actual,
    ChatE2ee: FakeE2ee,
    createChatKeyTransport: () => ({}),
    createIndexedDbKeyStore: () => ({}),
    createChatRepositories: () => ({
      rooms: { listByPilgrimage: mocks.roomsList, get: mocks.roomGet },
      messages: {
        list: mocks.messagesList,
        sendText: mocks.sendText,
        remove: mocks.messagesRemove,
        sendWithFiles: mocks.sendWithFiles,
        sendPollMessage: mocks.sendPollMessage,
      },
      reactions: { listByRoom: vi.fn(async () => ({ ok: true, data: [] })), toggle: vi.fn() },
      polls: {
        get: vi.fn(async () => ({ ok: false, error: { message: 'brak' } })),
        votes: vi.fn(async () => ({ ok: false, error: { message: 'brak' } })),
        create: mocks.pollsCreate,
        toggleVote: vi.fn(),
      },
      mentionGroups: { listByRoom: mocks.mgList, create: mocks.mgCreate, remove: mocks.mgRemove },
      pins: { listByRoom: mocks.pinsList, create: mocks.pinsCreate, remove: mocks.pinsRemove },
      prefs: { listByUser: mocks.prefsList, setMuted: mocks.prefsSetMuted },
      directory: {
        list: mocks.dirList,
        openDirect: mocks.openDirect,
        shareHistory: mocks.shareHistory,
      },
    }),
  }
})

vi.mock('@/app/queue', () => ({
  writeQueue: { enqueue: mocks.enqueue, flush: mocks.flush },
}))

vi.mock('@/features/chat/cache', () => ({
  loadRoomCache: vi.fn(async () => []),
  saveRoomCache: vi.fn(async () => undefined),
  loadReactionsCache: vi.fn(async () => []),
  saveReactionsCache: vi.fn(async () => undefined),
  clearAllChatCache: vi.fn(async () => undefined),
}))

vi.mock('@/stores/session', () => ({
  sessionClient: { fileUrl: () => '' },
  useSessionStore: () => ({
    token: 'tok-1',
    userId: 'u1',
    user: { id: 'u1', role: 'admin', name: 'Jan Kowalski' },
    isAuthenticated: true,
    isAdmin: true,
    clearSession: vi.fn(),
    logout: mocks.logout,
  }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pg1', title: 'Pielgrzymka 2026' } }),
}))

describe('useChatStore v2 (piny, prefs, katalog DM, wzmianki, replyTo)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    localStorage.removeItem('ordynariat:web:group-features:v1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  })

  it('ładuje i tworzy piny, wycisza pokój, otwiera rozmowę DM i wysyła replyTo + mentions', async () => {
    const store = useChatStore()
    await store.loadRooms()
    await store.loadDirectory()
    await store.loadPins('r-g1')
    await store.loadRoomPrefs()

    expect(store.pinsByRoom['r-g1']).toHaveLength(1)
    expect(store.mutedRoomIds['r-g1']).toBe(true)
    expect(store.officialPhoneForRoom(store.rooms[0])).toBe('+48500777666')
    expect(store.officialPhoneForRoom(store.rooms[1])).toBe('+48500111222')

    await store.toggleMute('r-g1', false)
    expect(mocks.prefsSetMuted).toHaveBeenCalledWith('r-g1', 'u1', false)
    expect(Boolean(store.mutedRoomIds['r-g1'])).toBe(false)

    await store.createPin('r-g1', {
      kind: 'reminder',
      title: 'Wieczór',
      body: 'Modlitwa wieczorna',
      expiresPreset: '7d',
    })
    expect(mocks.pinsCreate).toHaveBeenCalled()
    expect((store.pinsByRoom['r-g1'] || []).length).toBeGreaterThanOrEqual(2)

    await store.loadMessages('r-g1')
    expect(store.mentionsByRoom['r-g1']).toBe(1)

    await store.sendText('r-g1', 'Zgoda @all', { replyTo: 'm1', mentions: ['all'] })
    expect(mocks.sendText).toHaveBeenCalledWith(
      expect.objectContaining({
        room: 'r-g1',
        cipher: { ciphertext: 'enc:Zgoda @all', iv: 'iv', keyVersion: 1 },
        replyTo: 'm1',
        mentions: ['all'],
      }),
    )

    const dmRoom = await store.openDirectRoom('u2')
    expect(mocks.openDirect).toHaveBeenCalledWith('pg1', 'u2')
    expect(dmRoom?.id).toBe('r-dm1')

    await store.shareHistory('r-g1', 'Ks. Piotr')
    expect(mocks.shareHistory).toHaveBeenCalledWith('r-g1', { recipientName: 'Ks. Piotr' })
  })

  // ADR-0063: usunięcie = nagrobek lokalnie od razu (realtime potwierdzi to samo).
  it('starsze strony (ADR-0063 wyszukiwanie): doklejane z przodu, bez duplikatów, koniec historii tylko z odpowiedzi serwera', async () => {
    const store = useChatStore()
    await store.loadMessages('r-g1')
    const row = (id: string, created: string) => ({
      id,
      room: 'r-g1',
      author: 'u2',
      authorName: 'Anna N.',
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
    const page = (items: unknown[]) => ({
      ok: true,
      data: { page: 1, perPage: 30, totalItems: items.length, totalPages: 1, items },
    })
    // API zwraca malejąco; m1 (już w liście) jest duplikatem.
    mocks.messagesList.mockResolvedValueOnce(
      page([
        row('m1', '2026-08-15T10:00:00Z'),
        row('o2', '2026-08-14T10:00:00Z'),
        row('o1', '2026-08-13T10:00:00Z'),
      ]) as never,
    )
    vi.mocked(chatCacheMocks.saveRoomCache).mockClear()
    const res = await store.loadOlderMessages('r-g1')
    expect(res).toEqual({ ok: true, added: 2 })
    expect(store.messagesByRoom['r-g1']?.map((m) => m.id)).toEqual(['o1', 'o2', 'm1'])
    expect(chatCacheMocks.saveRoomCache).not.toHaveBeenCalled()
    expect(store.olderExhaustedByRoom['r-g1']).toBe(true) // strona krótsza niż 30

    // Błąd sieci nie oznacza końca historii i nie zmienia listy.
    store.olderExhaustedByRoom['r-g1'] = false
    mocks.messagesList.mockResolvedValueOnce({ ok: false, error: { kind: 'timeout' } } as never)
    expect((await store.loadOlderMessages('r-g1')).ok).toBe(false)
    expect(store.olderExhaustedByRoom['r-g1']).toBe(false)
    expect(store.messagesByRoom['r-g1']).toHaveLength(3)

    // Pełne przeładowanie (najnowsze 30) zeruje flagę końca historii.
    store.olderExhaustedByRoom['r-g1'] = true
    await store.loadMessages('r-g1')
    expect(store.olderExhaustedByRoom['r-g1']).toBe(false)
  })

  it('grupy wzmianek: ładuje, tworzy i usuwa w pokoju (ADR-0063)', async () => {
    const store = useChatStore()
    await store.loadMentionGroups('r-g1')
    expect(store.mentionGroupsByRoom['r-g1']?.map((g) => g.tag)).toEqual(['autokar-1'])
    const created = await store.createMentionGroup('r-g1', { tag: 'autokar-2', members: ['u3'] })
    expect(created.ok).toBe(true)
    expect(mocks.mgCreate).toHaveBeenCalledWith({ room: 'r-g1', tag: 'autokar-2', members: ['u3'] })
    expect(store.mentionGroupsByRoom['r-g1']?.map((g) => g.tag)).toEqual(['autokar-1', 'autokar-2'])
    await store.deleteMentionGroup('r-g1', 'g1')
    expect(mocks.mgRemove).toHaveBeenCalledWith('g1')
    expect(store.mentionGroupsByRoom['r-g1']?.map((g) => g.id)).toEqual(['g2'])
  })

  it('deleteMessage zamienia wiadomość w nagrobek bez treści', async () => {
    const store = useChatStore()
    await store.loadMessages('r-g1')
    const res = await store.deleteMessage('m1')
    expect(res.ok).toBe(true)
    expect(mocks.messagesRemove).toHaveBeenCalledWith('m1')
    const m = store.messagesByRoom['r-g1']?.find((x) => x.id === 'm1')
    expect(m?.deletedAt).toBeTruthy()
    expect(m?.body).toBe('')
    expect(m?.ciphertext).toBeUndefined()
  })

  it('deleteMessage bez zgody serwera zostawia wiadomość', async () => {
    mocks.messagesRemove.mockResolvedValueOnce({ ok: false, data: undefined })
    const store = useChatStore()
    await store.loadMessages('r-g1')
    const res = await store.deleteMessage('m1')
    expect(res.ok).toBe(false)
    const m = store.messagesByRoom['r-g1']?.find((x) => x.id === 'm1')
    expect(m?.deletedAt).toBeUndefined()
    expect(m?.body).toBe('@all Uwaga!')
  })

  it('ankieta: SSE create przed odpowiedzią POST nie dubluje wiadomości (#364)', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })
    const store = useChatStore()
    await store.loadRooms()
    store.ensureRealtime()
    mocks.pollsCreate.mockResolvedValueOnce({ ok: true, data: { id: 'p1' } })
    // Serwer rozgłasza `create` wiadomości ankiety, zanim klient dostanie odpowiedź na POST.
    mocks.sendPollMessage.mockImplementationOnce(async () => {
      await handlers.chat_messages?.({
        action: 'create',
        record: {
          id: 'm-poll',
          room: 'r-g1',
          author: 'u1',
          author_name: 'Jan K.',
          body: 'Kiedy zbiórka?',
          type: 'poll',
          poll: 'p1',
          pilgrimage: 'pg1',
          created: '2026-08-15 12:40:00.000Z',
        },
      })
      return {
        ok: true,
        data: {
          id: 'm-poll',
          room: 'r-g1',
          author: 'u1',
          authorName: 'Jan K.',
          body: 'Kiedy zbiórka?',
          type: 'poll',
          poll: 'p1',
          attachments: [],
          linkUrls: [],
          pilgrimage: 'pg1',
          group: 'g1',
          dmParticipants: [],
          mentions: [],
          created: '2026-08-15T12:40:00Z',
        },
      }
    })
    await store.createPoll('r-g1', 'Kiedy zbiórka?', ['Rano', 'Wieczorem'])
    expect(store.messagesByRoom['r-g1']?.filter((m) => m.id === 'm-poll')).toHaveLength(1)
    subSpy.mockRestore()
  })

  it('SSE create własnej wiadomości przed odpowiedzią POST: bez duplikatu (#364)', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })
    const store = useChatStore()
    await store.loadRooms()
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const before = store.messagesByRoom['r-g1']?.length ?? 0
    // Serwer rozgłasza `create` zanim klient dostanie odpowiedź na POST.
    let midway: string[] = []
    mocks.sendText.mockImplementationOnce(async (p: Record<string, unknown>) => {
      await handlers.chat_messages?.({
        action: 'create',
        record: {
          id: 'm2',
          room: String(p.room),
          author: 'u1',
          author_name: 'Jan K.',
          body: '',
          ciphertext: 'enc:Raz',
          iv: 'iv',
          key_version: 1,
          type: 'text',
          pilgrimage: 'pg1',
          created: '2026-08-15 12:31:00.000Z',
        },
      })
      // Już przed odpowiedzią POST: jedna kopia (zdarzenie SSE zastąpiło tymczasową, bez mignięcia).
      midway = (store.messagesByRoom['r-g1'] ?? []).map((m) => String(m.id))
      return {
        ok: true,
        data: {
          id: 'm2',
          room: String(p.room),
          author: 'u1',
          authorName: 'Jan K.',
          body: '',
          type: 'text',
          attachments: [],
          linkUrls: [],
          pilgrimage: 'pg1',
          group: 'g1',
          dmParticipants: [],
          replyTo: p.replyTo,
          mentions: p.mentions || [],
          created: '2026-08-15T12:31:00Z',
        },
      }
    })
    const res = await store.sendText('r-g1', 'Raz')
    expect(res.ok).toBe(true)
    expect(midway.filter((id) => id.startsWith('tmp_'))).toEqual([])
    expect(midway.filter((id) => id === 'm2')).toHaveLength(1)
    const list = store.messagesByRoom['r-g1'] ?? []
    expect(list.filter((m) => m.id === 'm2')).toHaveLength(1)
    expect(list.some((m) => String(m.id).startsWith('tmp_'))).toBe(false)
    expect(list).toHaveLength(before + 1)
    expect(list.find((m) => m.id === 'm2')?.body).toBe('Raz')
    subSpy.mockRestore()
  })

  it('resolves room on-demand when sending text or files after direct /chat/:roomId reload', async () => {
    mocks.roomsList.mockResolvedValueOnce({ ok: true, data: [] })
    const store = useChatStore()
    expect(store.rooms).toHaveLength(0)

    const textRes = await store.sendText('r-g1', 'Wiadomość po F5')
    expect(mocks.roomGet).toHaveBeenCalledWith('r-g1')
    expect(textRes.ok).toBe(true)
    expect(mocks.sendText).toHaveBeenCalledWith(
      expect.objectContaining({
        room: 'r-g1',
        pilgrimage: 'pg1',
        cipher: { ciphertext: 'enc:Wiadomość po F5', iv: 'iv', keyVersion: 1 },
      }),
    )

    const pdfFile = new File(['%PDF-1.4'], 'regulamin.pdf', { type: 'application/pdf' })
    const fileRes = await store.sendFiles('r-g1', [pdfFile], 'file', 'Załącznik PDF')
    expect(fileRes?.ok).toBe(true)
    // ADR-0062: serwer dostaje tylko szyfrogram `file0.bin`; nazwa, typ i klucz są w kopercie.
    const sent = mocks.sendWithFiles.mock.calls.at(-1)![0] as { files: File[] }
    expect(mocks.sendWithFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        room: 'r-g1',
        pilgrimage: 'pg1',
        type: 'file',
        body: '',
        cipher: { ciphertext: 'enc:Załącznik PDF', iv: 'iv', keyVersion: 1 },
      }),
    )
    expect(sent.files.map((f) => [f.name, f.type])).toEqual([['file0.bin', 'application/octet-stream']])
    expect(new TextDecoder().decode(await sent.files[0]!.arrayBuffer())).not.toContain('%PDF')
    const envelope = (globalThis as { __encryptedFiles?: unknown[][] }).__encryptedFiles!.at(-1)!
    expect(envelope).toEqual([
      expect.objectContaining({ id: 'file0', name: 'regulamin.pdf', type: 'application/pdf' }),
    ])

    // Bez podpisu też szyfrujemy: koperta niesie klucz pliku.
    const bare = await store.sendFiles('r-g1', [pdfFile], 'file', '')
    expect(bare?.ok).toBe(true)
    expect(mocks.sendWithFiles).toHaveBeenLastCalledWith(
      expect.objectContaining({ cipher: { ciphertext: 'enc:', iv: 'iv', keyVersion: 1 } }),
    )
  })

  it('dekoduje zdarzenia SSE chat_messages przez toChatMessage i czyści pamięć oraz ordynariat:chat:read w resetState', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })

    localStorage.setItem('ordynariat:chat:read:r-g1', '2026-08-15T10:00:00Z')
    const store = useChatStore()
    await store.loadRooms()
    store.ensureRealtime()

    await handlers.chat_messages?.({
      action: 'create',
      record: {
        id: 'm-sse',
        room: 'r-g1',
        author: 'u2',
        author_name: 'Anna Nowak',
        body: 'Nowa wiadomość',
        type: 'text',
        pilgrimage: 'pg1',
        dm_participants: ['u1', 'u2'],
        created: '2026-08-15 12:30:00.000Z',
      },
    })

    const msg = store.messagesByRoom['r-g1']?.find((m) => m.id === 'm-sse')
    expect(msg?.authorName).toBe('Anna Nowak')
    expect(msg?.created).toBe('2026-08-15T12:30:00.000Z')

    store.markRead('r-g1')
    expect(typeof (store as { resetState?: () => void }).resetState).toBe('function')
    ;(store as { resetState: () => void }).resetState()

    expect(store.rooms).toEqual([])
    expect(store.messagesByRoom).toEqual({})
    expect(localStorage.getItem('ordynariat:chat:read:r-g1')).toBeNull()
    subSpy.mockRestore()
  })

  it('403 z komunikatem o wyłączonym czacie nie pokazuje błędu listy pokoi (ADR-0117)', async () => {
    mocks.roomsList.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        status: 403,
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    } as never)
    const store = useChatStore()

    await store.loadRooms()

    expect(store.rooms).toEqual([])
    expect(store.error).toBeNull()
    expect(useGroupFeaturesStore().disabled).toContain('chat')
  })

  it('odmowa listy wiadomości z powodu wyłączonego czatu pielgrzymki ustawia flagę', async () => {
    mocks.messagesList.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        status: 403,
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    } as never)
    const store = useChatStore()

    await store.loadMessages('r-g1')

    expect(useGroupFeaturesStore().disabled).toContain('chat')
  })

  it('odmowa kluczy E2EE przy odblokowaniu pokoju ustawia flagę i nie pokazuje braku klucza', async () => {
    mocks.prepareRoom.mockRejectedValueOnce({
      kind: 'forbidden',
      status: 403,
      message: 'Brak uprawnień do tej operacji.',
      serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
    })
    const store = useChatStore()

    await store.loadMessages('r-g1')

    expect(useGroupFeaturesStore().disabled).toContain('chat')
    // Odmowa to nie brak sieci ani klucza - panel nie może pokazać komunikatu offline.
    expect(store.e2eeRoomState['r-g1']).toBeUndefined()
  })

  it('odmowa tożsamości E2EE (chat_user_keys) ustawia flagę i nie pokazuje braku klucza', async () => {
    mocks.init.mockRejectedValueOnce({
      kind: 'forbidden',
      status: 403,
      message: 'Brak uprawnień do tej operacji.',
      serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
    })
    const store = useChatStore()

    await store.loadMessages('r-g1')

    expect(useGroupFeaturesStore().disabled).toContain('chat')
    expect(store.e2eeRoomState['r-g1']).toBeUndefined()
  })

  it('odmowa wysłania z powodu wyłączonego czatu pielgrzymki: błąd, kopia failed i flaga czatu (ADR-0117)', async () => {
    mocks.sendText.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        status: 403,
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
        retryable: false,
      },
    } as never)
    const store = useChatStore()
    await store.loadMessages('r-g1')
    const res = await store.sendText('r-g1', 'Nie dojdzie')

    expect(res.ok).toBe(false)
    const local = (store.messagesByRoom['r-g1'] ?? []).filter((m) => m._tempId)
    expect(local).toHaveLength(1)
    expect(local[0]?._state).toBe('failed')
    expect(useGroupFeaturesStore().disabled).toContain('chat')
  })

  it('odmowa z powodu funkcji grupy nie ustawia flagi czatu pielgrzymki', async () => {
    mocks.sendText.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        status: 403,
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Ta funkcja jest wyłączona dla Twojej grupy.',
        retryable: false,
      },
    } as never)
    const store = useChatStore()
    await store.loadMessages('r-g1')
    const res = await store.sendText('r-g1', 'Nie dojdzie')

    expect(res.ok).toBe(false)
    expect(useGroupFeaturesStore().disabled).not.toContain('chat')
    expect(localStorage.getItem('ordynariat:web:group-features:v1')).toBeNull()
  })

  it('po 403 realtime nowy klient startuje, gdy czat jest znów włączony (ADR-0117)', async () => {
    const fetchMock = vi.fn(async () => ({ status: 403, ok: false, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    const features = useGroupFeaturesStore()
    const store = useChatStore()
    try {
      await store.loadRooms()
      store.ensureRealtime()
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      // Klient po 403 sam się zatrzymał - referencja w store nie może blokować nowego.
      await new Promise((resolve) => setTimeout(resolve, 0))
      features.setPilgrimageChatDisabled(true)
      features.setPilgrimageChatDisabled(false)
      store.ensureRealtime()
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    } finally {
      store.stopRealtime()
      vi.unstubAllGlobals()
    }
  })

  it('401 realtime nadal wylogowuje (ADR-0117)', async () => {
    const fetchMock = vi.fn(async () => ({ status: 401, ok: false, body: null }))
    vi.stubGlobal('fetch', fetchMock)
    const store = useChatStore()
    try {
      await store.loadRooms()
      store.ensureRealtime()
      await vi.waitFor(() => expect(mocks.logout).toHaveBeenCalled())
    } finally {
      store.stopRealtime()
      vi.unstubAllGlobals()
    }
  })

  it('przy zapisanym wyłączonym czacie ensureRealtime nic nie subskrybuje (ADR-0117)', async () => {
    localStorage.setItem(
      'ordynariat:web:group-features:v1',
      JSON.stringify({ groupId: '', disabled: [], chatDisabled: true }),
    )
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe')
    try {
      const store = useChatStore()
      store.ensureRealtime()
      expect(subSpy).not.toHaveBeenCalled()
    } finally {
      subSpy.mockRestore()
      localStorage.removeItem('ordynariat:web:group-features:v1')
    }
  })

  it('SSE: zaszyfrowana wiadomość z załącznikiem bez klucza (rotacja) dociąga klucze pokoju', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })
    const store = useChatStore()
    await store.loadRooms()
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()

    await handlers.chat_messages?.({
      action: 'create',
      record: {
        id: 'm-file',
        room: 'r-g1',
        author: 'u2',
        author_name: 'Anna Nowak',
        body: '',
        ciphertext: 'nokey',
        iv: 'iv',
        key_version: 2,
        type: 'file',
        attachments: ['file0_abcdefghij.bin'],
        pilgrimage: 'pg1',
        created: '2026-08-15 12:30:00.000Z',
      },
    })
    await new Promise((r) => setTimeout(r, 0))

    expect(mocks.prepareRoom).toHaveBeenCalledWith('r-g1')
    subSpy.mockRestore()
  })
})

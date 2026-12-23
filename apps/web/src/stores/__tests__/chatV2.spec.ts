import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as chatCacheMocks from '@/features/chat/cache'
import { useChatStore } from '../chat'
import { useGroupFeaturesStore } from '../groupFeatures'

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  /** #755: wymuszone szyfrogramy kolejnych wywołań `encrypt` - prawdziwe szyfrowanie nigdy się nie powtarza. */
  cipherQueue: [] as string[],
  /** #715: reakcje po wiadomości - test liczy żądania dociągu. */
  reactionsListByMessage: vi.fn(async (_id: string) => ({ ok: true, data: [] })),
  /** #715: dociąg sprawdzeń obecności - test liczy żądania. */
  attendanceList: vi.fn(async (_room: string) => ({ ok: true, data: [] })),
  /** #715: opcje każdego klienta realtime, żeby test mógł zasymulować utratę i powrót połączenia. */
  /** Zalogowana osoba; null = wylogowanie. */
  userId: 'u1' as string | null,
  realtimeOptions: [] as {
    onReconnected?: () => void
    onFirstSubscribed?: () => void
    onStatusChange?: (connected: boolean) => void
  }[],
  /** Trasa, z której store czyta otwarty pokój. */
  currentRoute: {
    value: { name: 'chat-room', params: { roomId: 'r-g1' } } as {
      name: string
      params: Record<string, string>
    },
  },
  /** Reaktywny kontekst pielgrzymki (getter w mocku) - zmiana unieważnia computed store'a. */
  pilgrimageState: { id: 'pg1' },
  pollsVote: vi.fn(
    async (
      _poll: string,
      _option: string,
      _user: string,
      _key?: string,
    ): Promise<{
      ok: boolean
      data?: unknown
      error?: { kind?: string; message?: string; retryable?: boolean }
    }> => ({ ok: true, data: undefined }),
  ),
  pollsCreate: vi.fn(
    async (_input: {
      room: string
      question: string
      options: { id: string; label: string }[]
      multi?: boolean
      idempotencyKey?: string
    }): Promise<{
      ok: boolean
      data?: { id: string }
      error?: { kind?: string; message?: string; retryable?: boolean }
    }> => ({ ok: true, data: { id: 'p1' } }),
  ),
  pollsGet: vi.fn(
    async (_poll: string): Promise<{ ok: boolean; data?: unknown; error?: { message?: string } }> => ({
      ok: true,
      data: {
        id: 'p1',
        room: 'r-g1',
        author: 'u2',
        question: 'Kto jedzie?',
        options: [{ id: 'o1', label: 'Tak' }],
        multi: false,
        created: '2026-08-15T10:00:00Z',
      },
    }),
  ),
  pollsUnvote: vi.fn(
    async (
      _poll: string,
      _option: string,
      _user: string,
    ): Promise<{
      ok: boolean
      data?: unknown
      error?: { kind?: string; message?: string; retryable?: boolean }
    }> => ({ ok: true, data: undefined }),
  ),
  reactionsToggle: vi.fn(
    async (
      _message: string,
      _emoji: string,
      _user: string,
    ): Promise<{
      ok: boolean
      data?: { added: boolean }
      error?: { kind?: string; message?: string; retryable?: boolean }
    }> => ({ ok: true, data: { added: true } }),
  ),
  sendPollMessage: vi.fn(
    async (_input: {
      room: string
      body: string
      pollId: string
      pilgrimage: string
      group?: string
      idempotencyKey?: string
    }): Promise<{
      ok: boolean
      data?: unknown
      error?: { kind?: string; message?: string; retryable?: boolean }
    }> => ({ ok: true, data: { id: 'm-poll' } }),
  ),
  prepareRoom: vi.fn(async (_room: string) => ({ state: 'ready' as const, version: 1 })),
  init: vi.fn(async () => 'ready' as const),
  /** Wpisy kolejki w kolejności dodania - kierunek cofnięcia czyta ostatni z nich (#762). */
  queueEntries: [] as { kind: string; ownerId?: string; payload: unknown; createdAt: string }[],
  enqueue: vi.fn(
    async (input: { kind: string; payload: unknown; ownerId?: string; idempotencyKey?: string }) => {
      mocks.queueEntries.push({
        ...input,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, mocks.queueEntries.length)).toISOString(),
      })
      return { id: `q${mocks.queueEntries.length}` }
    },
  ),
  queueList: vi.fn(async () => mocks.queueEntries),
  flush: vi.fn(async () => undefined),
  queueSubscribe: vi.fn((_listener: (count: number) => void) => () => undefined),
  queueDiscard: vi.fn(async (_id: string) => undefined),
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
  sendText: vi.fn(
    async (
      p: Record<string, unknown>,
    ): Promise<{
      ok: boolean
      data?: unknown
      error?: { kind?: string; message?: string; retryable?: boolean }
    }> => ({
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
    }),
  ),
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
      return { ciphertext: mocks.cipherQueue.shift() ?? `enc:${text}`, iv: 'iv', keyVersion: 1 }
    }
    decrypt = async (_room: string, m: { ciphertext?: string; body?: string }) =>
      m.ciphertext === 'nokey' ? '' : m.ciphertext ? m.ciphertext.replace(/^enc:/, '') : (m.body ?? '')
    decryptContent = async (room: string, m: { ciphertext?: string; body?: string }) => {
      // Test może wstrzymać odszyfrowanie (`__gate`) albo zasymulować brak klucza (`__locked`).
      const gate = (globalThis as { __gate?: (m: unknown) => unknown }).__gate
      if (gate) await gate(m)
      if ((globalThis as { __locked?: boolean }).__locked) throw new Error('no key')
      return this.decryptContent0(room, m)
    }
    decryptContent0 = async (room: string, m: { ciphertext?: string; body?: string }) => ({
      // `file:` to zaszyfrowany plik bez podpisu: treść pusta, ale klucz pliku jest w kopercie.
      text: String(m.ciphertext ?? '').startsWith('file:') ? '' : await this.decrypt(room, m),
      files: String(m.ciphertext ?? '').startsWith('file:')
        ? [{ id: 'f0', name: 'zalacznik.pdf', type: 'application/pdf' }]
        : [],
    })
  }
  /** Zapamiętuje opcje klienta realtime; poza tym działa jak prawdziwy klient (bez sieci w testach). */
  class RecordingRealtimeClient extends actual.RealtimeClient {
    constructor(opts: ConstructorParameters<typeof actual.RealtimeClient>[0]) {
      // Pierwszą subskrypcję (#810) zgłasza test, jak ponowne połączenie.
      super({ ...opts, onFirstSubscribed: undefined })
      mocks.realtimeOptions.push(opts)
    }
  }
  return {
    ...actual,
    RealtimeClient: RecordingRealtimeClient,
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
      reactions: {
        listByRoom: vi.fn(async () => ({ ok: true, data: [] })),
        listByMessage: mocks.reactionsListByMessage,
        toggle: mocks.reactionsToggle,
      },
      polls: {
        get: mocks.pollsGet,
        votes: vi.fn(async () => ({ ok: false, error: { message: 'brak' } })),
        create: mocks.pollsCreate,
        vote: mocks.pollsVote,
        unvote: mocks.pollsUnvote,
        toggleVote: vi.fn(),
      },
      mentionGroups: { listByRoom: mocks.mgList, create: mocks.mgCreate, remove: mocks.mgRemove },
      pins: { listByRoom: mocks.pinsList, create: mocks.pinsCreate, remove: mocks.pinsRemove },
      prefs: { listByUser: mocks.prefsList, setMuted: mocks.prefsSetMuted },
      attendance: { list: mocks.attendanceList },
      directory: {
        list: mocks.dirList,
        openDirect: mocks.openDirect,
        shareHistory: mocks.shareHistory,
      },
    }),
  }
})

vi.mock('@/app/queue', () => ({
  writeQueue: {
    enqueue: mocks.enqueue,
    flush: mocks.flush,
    list: mocks.queueList,
    subscribe: mocks.queueSubscribe,
    discard: mocks.queueDiscard,
  },
  onQueuedMessageSent: vi.fn(),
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
    get userId() {
      return mocks.userId
    },
    user: { id: 'u1', role: 'admin', name: 'Jan Kowalski' },
    isAuthenticated: true,
    isAdmin: true,
    clearSession: vi.fn(),
    logout: mocks.logout,
  }),
}))

vi.mock('@/router', () => ({
  router: { currentRoute: mocks.currentRoute },
}))

vi.mock('@/stores/pilgrimage', async () => {
  const { reactive } = await import('vue')
  mocks.pilgrimageState = reactive({ id: 'pg1' })
  return {
    usePilgrimageStore: () => ({
      get active() {
        return mocks.pilgrimageState.id ? { id: mocks.pilgrimageState.id, title: 'Pielgrzymka 2026' } : null
      },
      get activeId() {
        return mocks.pilgrimageState.id
      },
    }),
  }
})

// Kierunek cofnięcia czytający kolejkę (#762) nie może dziedziczyć wpisów z poprzedniego testu.
beforeEach(() => {
  mocks.queueEntries.length = 0
})

describe('useChatStore v2 (piny, prefs, katalog DM, wzmianki, replyTo)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.pilgrimageState.id = 'pg1'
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

  it('zmiana konta w trakcie wysyłania ankiety: wiadomość nie trafia do listy ani do cache (#810)', async () => {
    const store = useChatStore()
    await store.loadRooms()
    vi.mocked(chatCacheMocks.saveRoomCache).mockClear()
    mocks.pollsCreate.mockResolvedValueOnce({ ok: true, data: { id: 'p1' } })
    mocks.sendPollMessage.mockImplementationOnce(async () => {
      mocks.userId = 'u2'
      return {
        ok: true,
        data: {
          id: 'm-poll',
          room: 'r-g1',
          type: 'poll',
          poll: 'p1',
          created: '2026-08-15T12:40:00Z',
        },
      }
    })
    try {
      await store.createPoll('r-g1', 'Kiedy zbiórka?', ['Rano', 'Wieczorem'])
    } finally {
      mocks.userId = 'u1'
    }
    expect(store.messagesByRoom['r-g1']?.map((m) => m.id) ?? []).not.toContain('m-poll')
    expect(chatCacheMocks.saveRoomCache).not.toHaveBeenCalled()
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
    expect(res?.ok).toBe(true)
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
    expect(textRes?.ok).toBe(true)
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

    expect(res?.ok).toBe(false)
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

    expect(res?.ok).toBe(false)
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

  it('#832: czytelna historia w pokoju czekającym na klucz od razu zmienia stan na gotowy', async () => {
    mocks.prepareRoom.mockResolvedValueOnce({ state: 'waiting', version: 1 } as never)
    mocks.messagesList.mockResolvedValueOnce({
      ok: true,
      data: {
        page: 1,
        perPage: 30,
        totalItems: 1,
        totalPages: 1,
        items: [
          {
            id: 'm-832',
            room: 'r-g1',
            author: 'u2',
            body: '',
            ciphertext: 'enc:cześć',
            iv: 'iv',
            keyVersion: 1,
            type: 'text',
            created: '2026-08-15 12:30:00.000Z',
          },
        ],
      },
    } as never)
    const store = useChatStore()
    await store.loadMessages('r-g1')
    await vi.waitFor(() => expect(store.e2eeRoomState['r-g1']).toBe('ready'))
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

/** Strona odpowiedzi serwera: elementy podajemy rosnąco, API zwraca malejąco. */
const serverPage = <T>(itemsAsc: T[], totalPages = 1) => ({
  ok: true,
  data: { page: 1, perPage: 30, totalItems: itemsAsc.length, totalPages, items: [...itemsAsc].reverse() },
})

const serverRow = (id: string, created: string, body = id) => ({
  id,
  room: 'r-g1',
  author: 'u2',
  authorName: 'Anna N.',
  body,
  type: 'text',
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  group: 'g1',
  dmParticipants: [],
  mentions: [],
  created,
})

/** Mocki odpowiadają od razu, bez timerów: wystarczy jedno przejście przez kolejkę makrozadań. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('useChatStore: dociąg po ponownym połączeniu (#715)', () => {
  const defaultMessagesList = mocks.messagesList.getMockImplementation()

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.pilgrimageState.id = 'pg1'
    mocks.realtimeOptions.length = 0
    mocks.currentRoute.value = { name: 'chat-room', params: { roomId: 'r-g1' } }
    localStorage.removeItem('ordynariat:web:group-features:v1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    // Strumień z ramką PB_CONNECT, który nie kończy się sam; POST subskrypcji dostaje 200.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') return new Response('{}', { status: 200 })
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (c) =>
              c.enqueue(new TextEncoder().encode('event: PB_CONNECT\ndata: {"clientId":"c1"}\n\n')),
          }),
          { status: 200 },
        )
      }),
    )
  })

  afterEach(() => {
    useChatStore().stopRealtime()
    if (defaultMessagesList) mocks.messagesList.mockImplementation(defaultMessagesList)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
    localStorage.removeItem('ordynariat:web:group-features:v1')
  })

  /** Ponowne połączenie tak, jak zgłasza je klient realtime po udanej subskrypcji. */
  const reconnect = () => mocks.realtimeOptions.at(-1)?.onReconnected?.()

  const ids = (store: ReturnType<typeof useChatStore>) =>
    (store.messagesByRoom['r-g1'] ?? []).map((m) => m.id)

  const m1 = serverRow('m1', '2026-08-15T09:00:00Z')
  const m2 = serverRow('m2', '2026-08-15T10:00:00Z')
  const m3 = serverRow('m3', '2026-08-15T11:00:00Z')

  it('pierwsza subskrypcja dociąga otwarty pokój: wiadomość sprzed niej nie ginie (#810)', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1]) as never)
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, m2]) as never)
    mocks.realtimeOptions.at(-1)?.onFirstSubscribed?.()
    await vi.waitFor(() => expect(ids(store)).toEqual(['m1', 'm2']))
  })

  it('wylogowanie i brak odpowiedzi na wiadomość ankiety: czeka w kolejce autora (#810)', async () => {
    const store = useChatStore()
    await store.loadRooms()
    mocks.enqueue.mockClear()
    mocks.pollsCreate.mockResolvedValueOnce({ ok: true, data: { id: 'p1' } })
    mocks.sendPollMessage.mockImplementationOnce(async () => {
      mocks.userId = 'u2'
      return { ok: false, error: { kind: 'network', message: 'timeout', retryable: true } }
    })
    try {
      await store.createPoll('r-g1', 'Kiedy zbiórka?', ['Rano', 'Wieczorem'])
    } finally {
      mocks.userId = 'u1'
    }
    expect(mocks.enqueue).toHaveBeenCalledTimes(1)
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'chat.poll.create', ownerId: 'u1' }),
    )
  })

  it('pierwsza subskrypcja dociąga też ankiety i piny otwartego pokoju (#810)', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1]) as never)
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const pollRow = {
      ...serverRow('m-poll', '2026-08-15T12:00:00Z', 'Kto jedzie?'),
      type: 'poll',
      poll: 'p1',
    }
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, pollRow]) as never)
    mocks.pollsGet.mockClear()
    mocks.pinsList.mockClear()
    mocks.realtimeOptions.at(-1)?.onFirstSubscribed?.()
    await vi.waitFor(() => expect(ids(store)).toEqual(['m1', 'm-poll']))
    await vi.waitFor(() => expect(mocks.pollsGet).toHaveBeenCalledWith('p1'))
    expect(mocks.pinsList).toHaveBeenCalledWith('r-g1')
  })

  it('po wylogowaniu połączenie na żywo nie powstaje, a po zalogowaniu tak (#810)', () => {
    const store = useChatStore()
    const before = mocks.realtimeOptions.length
    try {
      mocks.userId = null
      store.ensureRealtime()
      expect(mocks.realtimeOptions).toHaveLength(before)
    } finally {
      mocks.userId = 'u1'
    }
    store.ensureRealtime()
    expect(mocks.realtimeOptions).toHaveLength(before + 1)
  })

  it('ponowne połączenie dociąga listę pokoi i otwarty pokój: bez duplikatów, z kopią w kolejce i pinami', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    // Wiadomość wysłana offline zostaje kopią w kolejce, aż serwer ją potwierdzi.
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    await store.sendText('r-g1', 'w kolejce')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    mocks.roomsList.mockClear()
    mocks.pinsList.mockClear()
    // Serwer: m3 z poprawioną treścią oraz dwie wiadomości z przerwy.
    mocks.messagesList.mockImplementation((async () =>
      serverPage([
        serverRow('m3', m3.created, 'poprawiona'),
        serverRow('m4', '2026-08-15T12:00:00Z'),
        serverRow('m5', '2026-08-15T13:00:00Z'),
      ])) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()

    const list = store.messagesByRoom['r-g1'] ?? []
    expect(list.map((m) => m.id).slice(0, 5)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5'])
    expect(list).toHaveLength(6)
    expect(new Set(list.map((m) => m.id)).size).toBe(list.length)
    expect(list.find((m) => m.id === 'm3')?.body).toBe('poprawiona')
    expect(list.at(-1)?._state).toBe('queued')
    expect(mocks.roomsList).toHaveBeenCalledTimes(1)
    expect(mocks.pinsList).toHaveBeenCalledWith('r-g1')
  })

  it('dziura większa niż strona: strony idą wstecz do najnowszej znanej wiadomości, starsze zostają', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    const gap = Array.from({ length: 9 }, (_, i) =>
      serverRow(`m${i + 4}`, `2026-08-15T${String(12 + i).padStart(2, '0')}:00:00Z`),
    )
    mocks.messagesList.mockImplementation((async (_room: string, opts?: { before?: string }) =>
      opts?.before ? serverPage([m1, m2, m3]) : serverPage(gap, 2)) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m1', 'm2', 'm3', ...gap.map((m) => m.id)])
    // Kursor obejmuje czas najstarszego wiersza (+1 ms): API filtruje ścisłym `created <`.
    const inclusive = new Date(Date.parse(String(gap[0]!.created)) + 1).toISOString()
    expect(mocks.messagesList).toHaveBeenLastCalledWith('r-g1', { perPage: 30, before: inclusive })
  })

  it('serwer nie łączy się ze znaną listą: lista zastępuje się najnowszą stroną, bez dziury', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    mocks.messagesList.mockImplementation((async () =>
      serverPage([
        serverRow('m7', '2026-08-15T15:00:00Z'),
        serverRow('m8', '2026-08-15T16:00:00Z'),
      ])) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m7', 'm8'])
    expect(store.olderExhaustedByRoom['r-g1']).toBe(false)
  })

  it('zatrzymanie realtime w trakcie dociągu: odpowiedź po wylogowaniu nie trafia do stanu', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    let release!: (value: unknown) => void
    const held = new Promise((resolve) => {
      release = resolve
    })
    mocks.messagesList.mockImplementation((() => held) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    store.stopRealtime()
    release(serverPage([m3, serverRow('m4', '2026-08-15T12:00:00Z')]))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m1', 'm2', 'm3'])
  })

  it('odpowiedź dla pokoju, który nie jest już otwarty, jest pomijana', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    let release!: (value: unknown) => void
    const held = new Promise((resolve) => {
      release = resolve
    })
    mocks.messagesList.mockImplementation((() => held) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    mocks.currentRoute.value = { name: 'chat-room', params: { roomId: 'r-dm1' } }
    release(serverPage([m3, serverRow('m4', '2026-08-15T12:00:00Z')]))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m1', 'm2', 'm3'])
    expect(store.messagesByRoom['r-dm1']).toBeUndefined()
  })

  it('przy wyłączonym czacie pielgrzymki ponowne połączenie nie wysyła żadnego żądania (ADR-0117)', async () => {
    const store = useChatStore()
    store.ensureRealtime()
    useGroupFeaturesStore().setPilgrimageChatDisabled(true)
    reconnect()
    await settle()

    expect(mocks.roomsList).not.toHaveBeenCalled()
    expect(mocks.messagesList).not.toHaveBeenCalled()
  })

  it('utrata połączenia, wyłączenie czatu, powrót: zero żądań wiadomości i żadnego oczekującego ponowienia', async () => {
    vi.useFakeTimers()
    try {
      const store = useChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const opts = mocks.realtimeOptions.at(-1)!
      // Nieudana strona dociągu zostawia oczekujące ponowienie (timer odstępu).
      mocks.messagesList.mockImplementation((async () => ({
        ok: false,
        error: { kind: 'timeout', message: 'timeout', retryable: true },
      })) as never)
      mocks.messagesList.mockClear()
      opts.onStatusChange?.(false) // utrata połączenia
      opts.onReconnected?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.messagesList).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(1)

      useGroupFeaturesStore().setPilgrimageChatDisabled(true) // czat wyłączony
      opts.onStatusChange?.(true) // połączenie wróciło
      opts.onReconnected?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(0)

      await vi.advanceTimersByTimeAsync(2500)
      expect(mocks.messagesList).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('kilka ponownych połączeń pod rząd: jeden przebieg w toku i co najwyżej jeden oczekujący', async () => {
    const store = useChatStore()
    let release!: (value: unknown) => void
    const held = new Promise((resolve) => {
      release = resolve
    })
    mocks.messagesList.mockImplementation((() => held) as never)

    store.ensureRealtime()
    reconnect()
    reconnect()
    reconnect()
    await settle()
    expect(mocks.messagesList).toHaveBeenCalledTimes(1)

    release(serverPage([m3, serverRow('m4', '2026-08-15T12:00:00Z')]))
    await settle()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(2)
    expect(mocks.roomsList).toHaveBeenCalledTimes(2)
  })

  it('lista pokoi wczytana po zatrzymaniu realtime nie wraca do stanu', async () => {
    const store = useChatStore()
    let releaseRooms!: (value: unknown) => void
    mocks.roomsList.mockImplementationOnce(
      (() => new Promise((resolve) => (releaseRooms = resolve))) as never,
    )

    store.ensureRealtime()
    reconnect()
    await settle()
    store.stopRealtime()
    releaseRooms({ ok: true, data: [{ id: 'r-stale' }] })
    await settle()

    expect(store.rooms).toEqual([])
  })

  /** Czas ISO rosnący z numerem wiadomości - kolejność listy jest kolejnością czasu. */
  const T = (n: number): string => new Date(Date.UTC(2026, 7, 15, 9, 0, 0) + n * 1000).toISOString()
  const range = (a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, i) => serverRow(`s${a + i}`, T(a + i)))
  /** Serwer z prawdziwą semantyką: malejąco po czasie (remis: id malejąco), ścisłe `before`, 30 na stronę. */
  const serverOf =
    (rows: ReturnType<typeof serverRow>[]) =>
    async (_room?: string, opts: { before?: string } = {}) => {
      // PocketBase trzyma `created` jako tekst ze spacją, a repozytorium normalizuje `before` do tej postaci (#715).
      const key = (r: ReturnType<typeof serverRow>) => String(r.created).replace('T', ' ')
      const before = opts.before?.replace('T', ' ')
      const filtered = rows
        .filter((r) => !before || key(r) < before)
        .sort((a, b) => key(b).localeCompare(key(a)) || b.id.localeCompare(a.id))
      return {
        ok: true as const,
        data: {
          page: 1,
          perPage: 30,
          totalItems: filtered.length,
          totalPages: Math.max(1, Math.ceil(filtered.length / 30)),
          items: filtered.slice(0, 30),
        },
      } as never
    }
  /** Handlery subskrypcji przechwycone od klienta realtime - test podaje zdarzenia live. */
  const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
  const spySubscribe = async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    return vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation(((
      topic: string,
      cb: (ev: { action: string; record: unknown }) => unknown,
    ) => {
      handlers[topic] = cb
      return () => {}
    }) as never)
  }
  const liveCreate = async (n: number) => {
    const record = {
      id: `s${n}`,
      room: 'r-g1',
      author: 'u2',
      author_name: 'Anna N.',
      body: `s${n}`,
      type: 'text',
      pilgrimage: 'pg1',
      group: 'g1',
      dm_participants: [],
      created: T(n).replace('T', ' '),
    }
    await handlers.chat_messages?.({ action: 'create', record })
  }

  it('kotwica sprzed loadRooms: 50 wiadomości w przerwie i live podczas listy bez dziury', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (value: unknown) => void
    mocks.roomsList.mockImplementationOnce((() => new Promise((resolve) => (release = resolve))) as never)

    reconnect()
    await settle()
    await liveCreate(54)
    mocks.messagesList.mockImplementation(serverOf(range(1, 54)))
    release({ ok: true, data: [] })
    await settle()
    await settle()

    expect(ids(store)).toEqual(range(1, 54).map((m) => m.id))
    s.mockRestore()
  })

  it('własna wiadomość wysłana w przerwie nie psuje kolejności dociągu', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadRooms()
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.sendText.mockImplementationOnce((async () => ({
      ok: true,
      data: serverRow('s5', T(5), 'moja'),
    })) as never)
    await store.sendText('r-g1', 'moja')

    mocks.messagesList.mockImplementation(serverOf(range(1, 6)))
    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6'])
    s.mockRestore()
  })

  it('wiadomość live w trakcie dociągu zachowuje kolejność czasu', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (value: unknown) => void
    mocks.messagesList.mockImplementationOnce((() => new Promise((resolve) => (release = resolve))) as never)

    reconnect()
    await settle()
    await liveCreate(6)
    release(serverPage(range(1, 5)))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6'])
    s.mockRestore()
  })

  it('nagrobek z realtime w trakcie strony nie wraca do treści', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (value: unknown) => void
    mocks.messagesList.mockImplementationOnce((() => new Promise((resolve) => (release = resolve))) as never)

    reconnect()
    await settle()
    await handlers.chat_messages?.({
      action: 'update',
      record: {
        id: 's3',
        room: 'r-g1',
        author: 'u2',
        author_name: 'Anna N.',
        body: '',
        type: 'text',
        pilgrimage: 'pg1',
        group: 'g1',
        dm_participants: [],
        created: T(3).replace('T', ' '),
        deleted_at: '2026-08-15 12:00:00.000Z',
        deleted_by: 'u2',
      },
    })
    release(serverPage(range(1, 4)))
    await settle()

    const message = store.messagesByRoom['r-g1']?.find((m) => m.id === 's3')
    expect(message?.deletedAt).toBeTruthy()
    expect(message?.body).toBe('')
    s.mockRestore()
  })

  it('nieudana strona ponawia po odstępie, a kotwica zostaje', async () => {
    vi.useFakeTimers()
    try {
      const s = await spySubscribe()
      const store = useChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const all = serverOf(range(1, 60))
      let calls = 0
      mocks.messagesList.mockImplementation((async (room: string, opts: { before?: string }) => {
        calls += 1
        if (calls === 2) {
          return { ok: false, error: { kind: 'timeout', message: 'timeout', retryable: true } }
        }
        return all(room, opts)
      }) as never)

      reconnect()
      await vi.advanceTimersByTimeAsync(2000)

      expect(calls).toBe(3)
      expect(ids(store)).toHaveLength(60)
      s.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('nowe połączenie w trakcie odstępu nie czeka: dociąg rusza od kotwicy', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const all = serverOf(range(1, 60))
    let fail = true
    mocks.messagesList.mockImplementation((async (room: string, opts: { before?: string }) => {
      if (opts.before && fail) {
        fail = false
        return { ok: false, error: { kind: 'timeout', message: 'timeout', retryable: true } }
      }
      return all(room, opts)
    }) as never)

    reconnect()
    await settle() // pierwsza strona, druga nieudana: czekanie 2 s
    reconnect() // nowe połączenie przerywa czekanie
    await settle()
    await settle()
    await settle()

    expect(ids(store)).toHaveLength(60)
    s.mockRestore()
  })

  it('dociąg 300 wiadomości: 5 stron, reakcje tylko najnowszej strony, lista zastąpiona najnowszą', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 30)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockClear()
    mocks.reactionsListByMessage.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 330)))

    reconnect()
    await settle()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(5)
    expect(mocks.reactionsListByMessage).toHaveBeenCalledTimes(30)
    expect(ids(store)).toHaveLength(30)
    expect(ids(store).at(-1)).toBe('s330')
    expect(store.olderExhaustedByRoom['r-g1']).toBe(false)

    // Drugi dociąg to nowy przebieg: reakcje najnowszej strony odświeżają się jeszcze raz.
    reconnect()
    await settle()
    await settle()
    expect(mocks.reactionsListByMessage).toHaveBeenCalledTimes(60)
    s.mockRestore()
  })

  it('start offline: po powrocie zasięgu dociąg wczytuje pokój', async () => {
    const s = await spySubscribe()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    const store = useChatStore()
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 5)))
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })

    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalled()
    expect(ids(store)).toEqual(['s1', 's2', 's3', 's4', 's5'])
    s.mockRestore()
  })

  it('ten sam czas na granicy strony: kursor obejmuje tę chwilę i kotwica wraca', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => serverRow(`s${i + 1}`, T(i - 10))),
      serverRow('s11', T(20)),
    ]
    mocks.messagesList.mockImplementation(serverOf(rows))
    await store.loadMessages('r-g1')

    const all = [
      ...rows,
      serverRow('s12', T(20)),
      serverRow('s13', T(20)),
      ...Array.from({ length: 28 }, (_, i) => serverRow(`s${i + 14}`, T(21 + i))),
    ]
    mocks.messagesList.mockImplementation(serverOf(all))

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toHaveLength(41)
    expect(ids(store)).toContain('s11')
    s.mockRestore()
  })

  it('ten sam czas na granicy strony bez remisu w ostatnich dwóch: kursor i tak obejmuje tę chwilę', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    // Kotwica na dole historii. W pełnej historii s5 i s6 mają ten sam czas, a granica
    // pierwszej strony wypada między s6 i s5 - ostatnie dwie mają różne czasy, więc brak
    // remisu nie dowodzi, że na następnej stronie nie ma kolejnej wiadomości z tego czasu.
    mocks.messagesList.mockImplementation(serverOf([serverRow('s1', T(1))]))
    await store.loadMessages('r-g1')
    const all = Array.from({ length: 35 }, (_, i) => serverRow(`s${i + 1}`, i + 1 === 6 ? T(5) : T(i + 1)))
    mocks.messagesList.mockImplementation(serverOf(all))

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(all.map((m) => m.id))
    s.mockRestore()
  })

  it('dociąg bez zmian nie podmienia listy', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const before = store.messagesByRoom['r-g1']

    reconnect()
    await settle()
    await settle()

    expect(store.messagesByRoom['r-g1']).toBe(before)
    s.mockRestore()
  })

  it('dociąg uzupełnia klucz pokoju i sprawdzenie obecności, jak live handler', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()
    mocks.attendanceList.mockClear()
    const rotated = {
      ...serverRow('s4', T(4)),
      body: '',
      ciphertext: 'nokey',
      iv: 'iv',
      keyVersion: 2,
    }
    const attendance = {
      ...serverRow('s5', T(5)),
      systemKind: 'attendance',
      systemMeta: { checkId: 'c9' },
    }
    mocks.messagesList.mockImplementation(serverOf([...range(1, 3), rotated, attendance]))

    reconnect()
    await settle()
    await settle()

    expect(mocks.prepareRoom).toHaveBeenCalled()
    expect(mocks.attendanceList).toHaveBeenCalledWith('r-g1')
    s.mockRestore()
  })

  it('kotwica z chwili utraty połączenia: live wiadomość nie przesuwa punktu startu', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.realtimeOptions.at(-1)?.onStatusChange?.(false)
    await liveCreate(54)
    mocks.messagesList.mockImplementation(serverOf(range(1, 54)))

    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(range(1, 54).map((m) => m.id))
    s.mockRestore()
  })

  it('kotwica znika po udanym dociągu: następny startuje od najnowszej wiadomości', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const opts = mocks.realtimeOptions.at(-1)!
    opts.onStatusChange?.(false)
    mocks.messagesList.mockImplementation(serverOf(range(100, 129)))
    reconnect()
    await settle()
    await settle()
    opts.onStatusChange?.(false)
    mocks.messagesList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 129)))

    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(1)
    s.mockRestore()
  })

  it('live zmiana w trakcie strony nie jest nadpisana pobranym wierszem', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (v: unknown) => void
    mocks.messagesList.mockImplementationOnce(() => new Promise((r) => (release = r)) as never)

    reconnect()
    await settle()
    await handlers.chat_messages?.({
      action: 'update',
      record: {
        id: 's3',
        room: 'r-g1',
        author: 'u2',
        author_name: 'Anna N.',
        body: 'live',
        type: 'text',
        pilgrimage: 'pg1',
        group: 'g1',
        dm_participants: [],
        created: T(3).replace('T', ' '),
      },
    })
    release(serverPage(range(1, 3)))
    await settle()
    await settle()

    expect(store.messagesByRoom['r-g1']?.find((m) => m.id === 's3')?.body).toBe('live')
    s.mockRestore()
  })

  it('live usunięcie w trakcie strony nie wraca z pobranej strony', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (v: unknown) => void
    mocks.messagesList.mockImplementationOnce(() => new Promise((r) => (release = r)) as never)

    reconnect()
    await settle()
    await handlers.chat_messages?.({ action: 'delete', record: { id: 's3', room: 'r-g1' } })
    release(serverPage(range(1, 3)))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['s1', 's2'])
    s.mockRestore()
  })

  it('zastąpienie listy zachowuje kopie lokalne, zmiany live i wiadomości nowsze od strony', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const all = serverOf(range(100, 400))
    let gate!: () => void
    const opened = new Promise<void>((resolve) => (gate = resolve))
    mocks.messagesList.mockImplementation((async (room: string, opts: { before?: string }) => {
      await opened
      return all(room, opts)
    }) as never)
    mocks.sendText.mockImplementationOnce((async () => ({
      ok: true,
      data: serverRow('s500', T(500), 'moja'),
    })) as never)

    reconnect()
    await settle()
    await liveCreate(9)
    await handlers.chat_messages?.({
      action: 'update',
      record: {
        id: 's3',
        room: 'r-g1',
        author: 'u2',
        author_name: 'Anna N.',
        body: 'live',
        type: 'text',
        pilgrimage: 'pg1',
        group: 'g1',
        dm_participants: [],
        created: T(3).replace('T', ' '),
      },
    })
    await store.sendText('r-g1', 'moja')
    gate()
    await settle()
    await settle()

    const list = store.messagesByRoom['r-g1'] ?? []
    // Stare zmiany live wypadły razem z resztą historii sprzed najnowszej strony - inaczej
    // zostałaby dziura, której nie da się dociągnąć. Nowsza własna wiadomość zostaje.
    expect(list.find((m) => m.id === 's3')).toBeUndefined()
    expect(list.some((m) => m.id === 's9')).toBe(false)
    expect(list.some((m) => m.id === 's500')).toBe(true)
    expect(list.some((m) => m.id === 's400')).toBe(true)
    expect(new Set(list.map((m) => m.id)).size).toBe(list.length)
    s.mockRestore()
  })

  it('zastąpienie: zmieniony live stary wiersz nie zostaje poza najnowszą stroną (bez dziury)', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 10)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const all = serverOf(range(1, 330))
    let calls = 0
    mocks.messagesList.mockImplementation((async (room: string, opts: { before?: string }) => {
      calls += 1
      const res = await all(room, opts)
      if (calls === 1) await liveCreate(5)
      return res
    }) as never)

    reconnect()
    await settle()
    await settle()
    await settle()

    expect(ids(store)).toEqual(range(301, 330).map((m) => m.id))
    s.mockRestore()
  })

  it('zastąpienie porównuje czasy jednym formatem: wiersz z tekstem PocketBase zostaje', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    // Cache może trzymać czas w postaci PocketBase (spacja) - string nie porówna go z ISO.
    mocks.messagesList.mockImplementation(serverOf([serverRow('s335', T(335).replace('T', ' '))]))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockImplementation(serverOf(range(1, 330)))

    reconnect()
    await settle()
    await settle()
    await settle()

    expect(ids(store)).toContain('s335')
    s.mockRestore()
  })

  it('zatrzymanie realtime kończy pracowników reakcji: bez nowych żądań po wylogowaniu', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockImplementation(serverOf(range(1, 330)))
    let release: (() => void)[] = []
    mocks.reactionsListByMessage.mockImplementation(
      () => new Promise((r) => release.push(() => r({ ok: true, data: [] }))) as never,
    )
    try {
      reconnect()
      await settle()
      const inFlight = mocks.reactionsListByMessage.mock.calls.length
      expect(inFlight).toBe(4)
      store.stopRealtime()
      for (let round = 0; round < 40 && release.length; round += 1) {
        const waiting = release
        release = []
        waiting.forEach((done) => done())
        await settle()
      }
      expect(mocks.reactionsListByMessage.mock.calls.length).toBe(inFlight)
    } finally {
      mocks.reactionsListByMessage.mockImplementation(async () => ({ ok: true, data: [] }))
    }
    s.mockRestore()
  })

  it('zatrzymanie realtime anuluje oczekujące ponowienie dociągu', async () => {
    vi.useFakeTimers()
    try {
      const s = await spySubscribe()
      const store = useChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      mocks.messagesList.mockImplementation((async () => ({
        ok: false,
        error: { kind: 'timeout', message: 'timeout', retryable: true },
      })) as never)
      reconnect()
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(1)
      store.stopRealtime()
      expect(vi.getTimerCount()).toBe(0)
      s.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('dwie nieudane strony ponawiają po 2 s i 5 s', async () => {
    vi.useFakeTimers()
    try {
      const s = await spySubscribe()
      const store = useChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const all = serverOf(range(1, 60))
      let calls = 0
      mocks.messagesList.mockImplementation((async (room: string, opts: { before?: string }) => {
        calls += 1
        if (calls === 2 || calls === 3) {
          return { ok: false, error: { kind: 'timeout', message: 'timeout', retryable: true } }
        }
        return all(room, opts)
      }) as never)
      reconnect()
      await vi.advanceTimersByTimeAsync(2000)
      await vi.advanceTimersByTimeAsync(5000)
      expect(calls).toBe(4)
      s.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('dociąg prosi o klucz i obecność najwyżej raz na pokój', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()
    mocks.attendanceList.mockClear()
    const keyless = range(4, 40).map((r) => ({
      ...r,
      body: '',
      ciphertext: 'nokey',
      iv: 'iv',
      keyVersion: 2,
    }))
    const attendance = range(41, 50).map((r) => ({
      ...r,
      systemKind: 'attendance',
      systemMeta: { checkId: 'c1' },
    }))
    mocks.messagesList.mockImplementation(serverOf([...range(1, 3), ...keyless, ...attendance]))

    reconnect()
    await settle()
    await settle()

    expect(mocks.prepareRoom).toHaveBeenCalledTimes(1)
    expect(mocks.attendanceList).toHaveBeenCalledTimes(1)
    s.mockRestore()
  })

  it('zaszyfrowany plik bez podpisu nie jest wiadomością bez klucza', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()
    const fileNoCaption = {
      ...serverRow('s4', T(4)),
      body: '',
      ciphertext: 'file:bez-podpisu',
      iv: 'iv',
      keyVersion: 1,
    }
    mocks.messagesList.mockImplementation(serverOf([...range(1, 3), fileNoCaption]))

    reconnect()
    await settle()
    await settle()

    expect(mocks.prepareRoom).not.toHaveBeenCalled()
    s.mockRestore()
  })

  it('reakcje wiadomości z przerwy są odświeżane także wtedy, gdy były już znane', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    await store.loadReactions('s3')
    mocks.reactionsListByMessage.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 5)))

    reconnect()
    await settle()
    await settle()

    expect(mocks.reactionsListByMessage).toHaveBeenCalledWith('s3')
    s.mockRestore()
  })

  it('druga utrata odświeża reakcje znanych wiadomości', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 20)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const opts = mocks.realtimeOptions.at(-1)!
    opts.onStatusChange?.(false)
    opts.onStatusChange?.(true)
    reconnect()
    await settle()
    await settle()
    // Reakcja dodana do starej wiadomości podczas drugiej przerwy.
    mocks.reactionsListByMessage.mockImplementation((async (id: string) => ({
      ok: true,
      data: id === 's5' ? [{ id: 'x5', message: 's5', emoji: '👍', user: 'u2' }] : [],
    })) as never)
    opts.onStatusChange?.(false)
    opts.onStatusChange?.(true)
    reconnect()
    await settle()
    await settle()

    expect(store.reactionsByMessage['s5']).toHaveLength(1)
    s.mockRestore()
  })

  it('pierwsze online nie liczy kotwicy: 200 live i przerwa jednej wiadomości to jedno żądanie', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 30)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const opts = mocks.realtimeOptions.at(-1)!
    opts.onStatusChange?.(true)
    for (let i = 31; i <= 230; i += 1) await liveCreate(i)
    opts.onStatusChange?.(false)
    mocks.messagesList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 231)))
    opts.onStatusChange?.(true)
    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(1)
    expect(ids(store)).toHaveLength(231)
    expect(ids(store)[0]).toBe('s1')
    s.mockRestore()
  })

  it('puste mieszkanie przy pierwszym połączeniu: 50 live i przerwa jednej wiadomości daje 51', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf([]))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const opts = mocks.realtimeOptions.at(-1)!
    opts.onStatusChange?.(true)
    for (let i = 1; i <= 50; i += 1) await liveCreate(i)
    opts.onStatusChange?.(false)
    mocks.messagesList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 51)))
    opts.onStatusChange?.(true)
    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(1)
    expect(ids(store)).toHaveLength(51)
    s.mockRestore()
  })

  it('online bez wcześniejszej utraty: kotwica z bieżącej listy, live jej nie przesuwa', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    // Pierwsze `online` tylko otwiera klienta; kotwicę liczy dopiero kolejne, jak po utracie.
    mocks.realtimeOptions.at(-1)?.onStatusChange?.(true)
    mocks.realtimeOptions.at(-1)?.onStatusChange?.(true)
    await liveCreate(54)
    mocks.messagesList.mockImplementation(serverOf(range(1, 54)))

    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(range(1, 54).map((m) => m.id))
    s.mockRestore()
  })

  it('spóźniona odpowiedź listy pokoi nie zdejmuje wskaźnika nowszego żądania', async () => {
    const store = useChatStore()
    let releaseFirst!: (v: unknown) => void
    let releaseSecond!: (v: unknown) => void
    mocks.roomsList
      .mockImplementationOnce(() => new Promise((r) => (releaseFirst = r)) as never)
      .mockImplementationOnce(() => new Promise((r) => (releaseSecond = r)) as never)
    const first = store.loadRooms()
    const second = store.loadRooms()
    releaseFirst({ ok: true, data: [] })
    await first
    expect(store.loadingRooms).toBe(true)
    releaseSecond({ ok: true, data: [] })
    await second
    expect(store.loadingRooms).toBe(false)
  })

  it('odpowiedź listy pokoi dla pielgrzymki, która przestała być aktywna, jest pomijana', async () => {
    const store = useChatStore()
    let release!: (v: unknown) => void
    mocks.roomsList.mockImplementationOnce(() => new Promise((r) => (release = r)) as never)
    const pending = store.loadRooms()
    mocks.pilgrimageState.id = 'pg2'
    release({ ok: true, data: [{ id: 'r-stale' }] })
    await pending

    expect(store.rooms).toEqual([])
  })

  it('udane wczytanie najnowszej strony resetuje kotwicę dociągu', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const opts = mocks.realtimeOptions.at(-1)!
    opts.onStatusChange?.(false)
    mocks.messagesList.mockImplementation(serverOf(range(1, 90)))
    await store.loadMessages('r-g1')
    opts.onStatusChange?.(false)
    mocks.messagesList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 120)))

    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(2)
    s.mockRestore()
  })

  it('pusta lista przy pierwszej utracie nie udaje połączenia po jednej stronie', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    store.ensureRealtime()
    mocks.realtimeOptions.at(-1)?.onStatusChange?.(false)
    mocks.messagesList.mockImplementation(serverOf(range(1, 100)))

    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(4)
    s.mockRestore()
  })

  it('pusta lista przy utracie i koniec historii: cała dociągnięta historia zostaje', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    store.ensureRealtime()
    mocks.realtimeOptions.at(-1)?.onStatusChange?.(false)
    mocks.messagesList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 100)))

    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toHaveLength(100)
    s.mockRestore()
  })
})

/** #755: zaszyfrowany wiersz serwera (szyfrogram `enc:` + treść, jak w atrapie E2EE); autor domyślnie z sesji. */
const encryptedRow = (id: string, created: string, text: string, author = 'u1') => ({
  id,
  room: 'r-g1',
  author,
  authorName: author === 'u1' ? 'Jan K.' : 'Anna N.',
  body: '',
  ciphertext: `enc:${text}`,
  iv: 'iv',
  keyVersion: 1,
  type: 'text',
  attachments: [],
  linkUrls: [],
  pilgrimage: 'pg1',
  group: 'g1',
  dmParticipants: [],
  mentions: [],
  created,
})

describe('useChatStore: kopia offline potwierdzona przez serwer (#755)', () => {
  const at = (minute: number) => `2026-08-15T10:${String(minute).padStart(2, '0')}:00Z`

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.pilgrimageState.id = 'pg1'
    mocks.currentRoute.value = { name: 'chat-room', params: { roomId: 'r-g1' } }
    mocks.cipherQueue.length = 0
    localStorage.removeItem('ordynariat:web:group-features:v1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  })

  const setOnline = (online: boolean) =>
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })

  /** Wysyłka offline: kopia trafia do kolejki, a serwer o niej jeszcze nie wie. */
  const sendOffline = async (store: ReturnType<typeof useChatStore>, text: string) => {
    setOnline(false)
    await store.sendText('r-g1', text)
    setOnline(true)
  }

  /** Dociąg najnowszej strony tak, jak serwer zwraca ją w chwili wywołania. */
  const fetchPage = async (
    store: ReturnType<typeof useChatStore>,
    rows: ReturnType<typeof encryptedRow>[],
    totalPages = 1,
  ) => {
    mocks.messagesList.mockResolvedValueOnce(serverPage(rows, totalPages))
    await store.loadMessages('r-g1')
  }

  /** Stary wiersz serwera sprzed szyfrowania: ta sama treść jawna, bez szyfrogramu. */
  const plaintextRow = (id: string, created: string, body: string, extra: Record<string, unknown> = {}) => ({
    ...encryptedRow(id, created, body),
    body,
    ciphertext: '',
    ...extra,
  })

  const listOf = (store: ReturnType<typeof useChatStore>) => store.messagesByRoom['r-g1'] ?? []

  it('(a) wiadomość wysłana offline i potwierdzona po utracie odpowiedzi jest widoczna raz', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Jeden')
    await fetchPage(store, [encryptedRow('s1', at(1), 'Jeden')])
    expect(listOf(store).map((m) => m.id)).toEqual(['s1'])
  })

  it('(b) dwie wysyłki tej samej treści, potwierdzona jedna: jeden wiersz serwera i jedna kopia w kolejce', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Hej')
    await sendOffline(store, 'Hej')
    await fetchPage(store, [encryptedRow('s1', at(1), 'Hej')])
    const list = listOf(store)
    expect(list).toHaveLength(2)
    expect(list[0]?.id).toBe('s1')
    expect(list[1]?._state).toBe('queued')
  })

  it('(c) kopia nieznana serwerowi zostaje w kolejce i nie jest dublowana', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Nieznana')
    await fetchPage(store, [encryptedRow('s1', at(1), 'Inna')])
    const list = listOf(store)
    expect(list.map((m) => m.body)).toEqual(['Inna', 'Nieznana'])
    expect(list[1]?._state).toBe('queued')
    expect(mocks.enqueue).toHaveBeenCalledTimes(1)
  })

  it('(d) szyfrogram bez odczytanej treści (brak klucza) potwierdza kopię po szyfrogramie', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Raz')
    await fetchPage(store, [{ ...encryptedRow('s1', at(1), 'Raz'), keyVersion: 0 }])
    const list = listOf(store)
    expect(list.map((m) => m.id)).toEqual(['s1'])
    expect(list[0]?.body).toBe('')
  })

  it('(e) cudza wiadomość o tej samej treści nie zużywa mojej kopii', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Hej')
    await fetchPage(store, [encryptedRow('s2', at(1), 'Hej', 'u2')])
    const list = listOf(store)
    expect(list).toHaveLength(2)
    expect(list[0]?.id).toBe('s2')
    expect(list[1]).toMatchObject({ author: 'u1', _state: 'queued' })
  })

  it('(f) wiersz już znany na liście nie zużywa kopii, która czeka na własne potwierdzenie', async () => {
    const store = useChatStore()
    await fetchPage(store, [encryptedRow('s1', at(1), 'Hej')])
    await sendOffline(store, 'Hej')
    await fetchPage(store, [encryptedRow('s1', at(1), 'Hej')])
    const list = listOf(store)
    expect(list).toHaveLength(2)
    expect(list[0]?.id).toBe('s1')
    expect(list[1]?._state).toBe('queued')
  })

  it('(g) kopia w kolejce zostaje przy starym jawnym wierszu o tej samej treści', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Amen')
    await fetchPage(store, [plaintextRow('old', at(1), 'Amen')])
    const list = listOf(store)
    expect(list.map((m) => m.id)).toEqual(['old', expect.stringMatching(/^tmp_/)])
    expect(list[1]?._state).toBe('queued')
  })

  it('(h) nieudana kopia zostaje przy starym jawnym wierszu o tej samej treści', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    mocks.enqueue.mockRejectedValueOnce(new Error('idb') as never)
    await sendOffline(store, 'Amen')
    await fetchPage(store, [plaintextRow('old', at(1), 'Amen')])
    const list = listOf(store)
    expect(list.map((m) => m.id)).toEqual(['old', expect.stringMatching(/^tmp_/)])
    expect(list[1]?._state).toBe('failed')
  })

  it('(i) kopia w kolejce zostaje przy własnej ankiecie o tym samym pytaniu', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Kto jedzie?')
    await fetchPage(store, [plaintextRow('poll', at(1), 'Kto jedzie?', { type: 'poll', poll: 'p1' })])
    const list = listOf(store)
    expect(list.map((m) => m.id)).toEqual(['poll', expect.stringMatching(/^tmp_/)])
    expect(list[1]?._state).toBe('queued')
  })

  it('(j) strona dociera w trakcie POST, potem POST się udaje: wiadomość raz jako wysłana, stary wiersz zostaje', async () => {
    const store = useChatStore()
    await store.loadRooms()
    let release!: (v: unknown) => void
    mocks.sendText.mockImplementationOnce((() => new Promise((r) => (release = r))) as never)
    const sending = store.sendText('r-g1', 'Amen')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await fetchPage(store, [plaintextRow('old', at(1), 'Amen')])
    release({ ok: true, data: encryptedRow('new', at(2), 'Amen') })
    await sending
    expect(listOf(store).map((m) => m.id)).toEqual(['old', 'new'])
  })

  it('(k) starsza strona z potwierdzonym wierszem zużywa kopię, potem pełne przeładowanie jej nie wskrzesza', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    await sendOffline(store, 'Raz')
    await fetchPage(store, [encryptedRow('n1', at(2), 'nowsza')], 2)
    mocks.messagesList.mockResolvedValueOnce(serverPage([encryptedRow('s1', at(1), 'Raz')]) as never)
    await store.loadOlderMessages('r-g1')
    const afterOlder = listOf(store).map((m) => m.id)
    await fetchPage(store, [encryptedRow('s1', at(1), 'Raz'), encryptedRow('n1', at(2), 'nowsza')])
    expect({ afterOlder, afterReload: listOf(store).map((m) => m.id) }).toEqual({
      afterOlder: ['s1', 'n1'],
      afterReload: ['s1', 'n1'],
    })
  })

  // Prawdziwe szyfrowanie nie powtarza szyfrogramu dla tej samej treści - atrapa domyślnie tak robi,
  // więc ten test wymusza różne szyfrogramy: potwierdzenie trafia w kopię po szyfrogramie, nie po treści.
  it('(l) ta sama treść, różne szyfrogramy: potwierdzony wiersz zużywa tylko pasującą kopię', async () => {
    const store = useChatStore()
    await fetchPage(store, [])
    mocks.cipherQueue.push('enc:Hej-1', 'enc:Hej-2')
    await sendOffline(store, 'Hej')
    await sendOffline(store, 'Hej')
    await fetchPage(store, [{ ...encryptedRow('s1', at(1), 'Hej'), ciphertext: 'enc:Hej-2' }])
    const list = listOf(store)
    expect(list.map((m) => m.id)).toEqual(['s1', expect.stringMatching(/^tmp_/)])
    expect(list[1]?.ciphertext).toBe('enc:Hej-1')
    expect(list[1]?._state).toBe('queued')
  })
})

describe('useChatStore: jeden klucz idempotencji na wiadomość (#756)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.pilgrimageState.id = 'pg1'
    mocks.currentRoute.value = { name: 'chat-room', params: { roomId: 'r-g1' } }
    localStorage.removeItem('ordynariat:web:group-features:v1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  })

  const lastSentKey = () => mocks.sendText.mock.calls.at(-1)?.[0].idempotencyKey
  const lastQueuedKey = () => mocks.enqueue.mock.calls.at(-1)?.[0]?.idempotencyKey

  it('po błędzie ponawialnym ten sam klucz trafia do pierwszego POST i do kolejki', async () => {
    mocks.sendText.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = useChatStore()
    await store.loadRooms()

    await store.sendText('r-g1', 'Raz')

    expect(lastSentKey()).toEqual(expect.any(String))
    expect(lastQueuedKey()).toBe(lastSentKey())
  })

  it('offline też używa klucza (bez pierwszego POST)', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    const store = useChatStore()
    await store.loadRooms()

    await store.sendText('r-g1', 'Offline')

    expect(mocks.sendText).not.toHaveBeenCalled()
    expect(lastQueuedKey()).toEqual(expect.any(String))
  })

  it('dwie wiadomości dostają dwa różne klucze', async () => {
    const store = useChatStore()
    await store.loadRooms()

    await store.sendText('r-g1', 'Raz')
    await store.sendText('r-g1', 'Dwa')

    const keys = mocks.sendText.mock.calls.slice(-2).map(([input]) => input.idempotencyKey)
    expect(keys[0]).toEqual(expect.any(String))
    expect(keys[1]).not.toBe(keys[0])
  })

  it('po odmowie 4xx kolejna próba użytkownika ma nowy klucz i się udaje', async () => {
    mocks.sendText.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'validation', message: 'Złe dane', retryable: false },
    })
    const store = useChatStore()
    await store.loadRooms()

    const refused = await store.sendText('r-g1', 'Raz')
    expect(refused?.ok).toBe(false)
    expect(mocks.enqueue).not.toHaveBeenCalled()
    const refusedKey = lastSentKey()

    const retried = await store.sendText('r-g1', 'Raz')
    expect(retried?.ok).toBe(true)
    expect(lastSentKey()).not.toBe(refusedKey)
  })

  it('głos: klucz z pierwszego POST trafia też do kolejki po błędzie ponawialnym', async () => {
    mocks.pollsVote.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = useChatStore()

    await store.votePoll('p1', 'o1')

    const sentKey = mocks.pollsVote.mock.calls.at(-1)?.[3]
    expect(sentKey).toEqual(expect.any(String))
    expect(mocks.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'chat.poll.vote', idempotencyKey: sentKey }),
    )
  })

  it('głos offline trafia do kolejki z kluczem, bez POST', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    const store = useChatStore()

    await store.votePoll('p1', 'o1')

    expect(mocks.pollsVote).not.toHaveBeenCalled()
    expect(mocks.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'chat.poll.vote', idempotencyKey: expect.any(String) }),
    )
  })

  it('dwa głosy dostają dwa różne klucze', async () => {
    const store = useChatStore()

    await store.votePoll('p1', 'o1')
    await store.votePoll('p2', 'o2')

    const keys = mocks.pollsVote.mock.calls.slice(-2).map(([, , , key]) => key)
    expect(keys[0]).toEqual(expect.any(String))
    expect(keys[1]).not.toBe(keys[0])
  })

  it('ankieta: jeden klucz dla POST ankiety, wiadomości i kolejki', async () => {
    mocks.sendPollMessage.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = useChatStore()
    await store.loadRooms()

    await store.createPoll('r-g1', 'Kiedy zbiórka?', ['Rano', 'Wieczorem'])

    const pollKey = mocks.pollsCreate.mock.calls.at(-1)?.[0]?.idempotencyKey
    expect(pollKey).toEqual(expect.any(String))
    expect(mocks.sendPollMessage.mock.calls.at(-1)?.[0]?.idempotencyKey).toBe(pollKey)
    expect(mocks.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'chat.poll.create', idempotencyKey: pollKey }),
    )
  })

  it('ankieta offline trafia do kolejki z kluczem, bez POST', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    const store = useChatStore()
    await store.loadRooms()

    await store.createPoll('r-g1', 'Kiedy zbiórka?', ['Rano'])

    expect(mocks.pollsCreate).not.toHaveBeenCalled()
    expect(mocks.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'chat.poll.create', idempotencyKey: expect.any(String) }),
    )
  })

  it('ankieta: błąd POST ankiety trafia do kolejki z tym samym kluczem', async () => {
    mocks.pollsCreate.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = useChatStore()
    await store.loadRooms()

    await store.createPoll('r-g1', 'Kiedy zbiórka?', ['Rano'])

    const pollKey = mocks.pollsCreate.mock.calls.at(-1)?.[0]?.idempotencyKey
    expect(pollKey).toEqual(expect.any(String))
    expect(mocks.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'chat.poll.create', idempotencyKey: pollKey }),
    )
  })
})

describe('useChatStore: przeładowanie pokoju w trakcie zmian (#757)', () => {
  const t = (n: number) => new Date(Date.UTC(2026, 7, 15, 9, 0, 0) + n * 1000).toISOString()
  const ids = (store: ReturnType<typeof useChatStore>) =>
    (store.messagesByRoom['r-g1'] ?? []).map((m) => m.id)
  /** Handlery subskrypcji przechwycone od klienta realtime - test podaje zdarzenia live. */
  const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
  const spySubscribe = async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    return vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation(((
      topic: string,
      cb: (ev: { action: string; record: unknown }) => unknown,
    ) => {
      handlers[topic] = cb
      return () => {}
    }) as never)
  }
  /** Następne żądanie strony czeka, aż test je zwolni - w trakcie może przyjść realtime. */
  const holdNextPage = () => {
    let release!: (v: unknown) => void
    const held = new Promise((resolve) => (release = resolve))
    mocks.messagesList.mockImplementationOnce((() => held) as never)
    return { release }
  }
  const live = (action: string, id: string, created: string, extra: Record<string, unknown> = {}) => ({
    action,
    record: {
      id,
      room: 'r-g1',
      author: 'u2',
      author_name: 'Anna N.',
      body: id,
      type: 'text',
      pilgrimage: 'pg1',
      group: 'g1',
      dm_participants: [],
      created: created.replace('T', ' '),
      ...extra,
    },
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.pilgrimageState.id = 'pg1'
    mocks.currentRoute.value = { name: 'chat-room', params: { roomId: 'r-g1' } }
    localStorage.removeItem('ordynariat:web:group-features:v1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    // Strumień z ramką PB_CONNECT, który nie kończy się sam; POST subskrypcji dostaje 200.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') return new Response('{}', { status: 200 })
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (c) =>
              c.enqueue(new TextEncoder().encode('event: PB_CONNECT\ndata: {"clientId":"c1"}\n\n')),
          }),
          { status: 200 },
        )
      }),
    )
  })

  afterEach(() => {
    useChatStore().stopRealtime()
    const g = globalThis as { __gate?: unknown; __locked?: boolean }
    g.__gate = undefined
    g.__locked = false
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.removeItem('ordynariat:web:group-features:v1')
  })

  it('potwierdzenie realtime w trakcie strony zostaje', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]) as never,
    )
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    await store.sendText('r-g1', 'moja')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.(
      live('create', 's9', t(9), { author: 'u1', author_name: 'Jan K.', body: '', ciphertext: 'enc:moja' }),
    )
    held.release(serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]))
    await loading

    expect(ids(store)).toEqual(['s1', 's2', 's9'])
    expect(ids(store).filter((id) => id.startsWith('tmp_'))).toEqual([])
    s.mockRestore()
  })

  it('cudza wiadomość odebrana w trakcie strony zostaje', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(serverPage([serverRow('s1', t(1))]) as never)
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.(live('create', 's9', t(9)))
    held.release(serverPage([serverRow('s1', t(1))]))
    await loading

    expect(ids(store)).toEqual(['s1', 's9'])
    s.mockRestore()
  })

  it('usunięcie realtime w trakcie strony nie wraca z pobranej strony', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2)), serverRow('s3', t(3))]) as never,
    )
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.({ action: 'delete', record: { id: 's3', room: 'r-g1' } })
    held.release(serverPage([serverRow('s1', t(1)), serverRow('s2', t(2)), serverRow('s3', t(3))]))
    await loading

    expect(ids(store)).toEqual(['s1', 's2'])
    s.mockRestore()
  })

  it('wiersz nieobecny na serwerze i nietknięty przez realtime znika przy przeładowaniu', async () => {
    const store = useChatStore()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]) as never,
    )
    await store.loadMessages('r-g1')
    mocks.messagesList.mockResolvedValueOnce(serverPage([serverRow('s2', t(2))]) as never)
    await store.loadMessages('r-g1')

    expect(ids(store)).toEqual(['s2'])
  })

  it('własna wiadomość potwierdzona odpowiedzią POST w trakcie strony zostaje', async () => {
    const store = useChatStore()
    await store.loadRooms()
    mocks.messagesList.mockResolvedValueOnce(serverPage([serverRow('s1', t(1))]) as never)
    await store.loadMessages('r-g1')
    let releaseSend!: (v: unknown) => void
    mocks.sendText.mockImplementationOnce((() => new Promise((r) => (releaseSend = r))) as never)
    const sending = store.sendText('r-g1', 'moja')
    await vi.waitFor(() => expect(releaseSend).toBeTypeOf('function'))
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    releaseSend({
      ok: true,
      data: { ...serverRow('s9', t(9), 'moja'), author: 'u1', authorName: 'Jan K.' },
    })
    await sending
    held.release(serverPage([serverRow('s1', t(1))]))
    await loading

    expect(ids(store)).toContain('s9')
  })

  it('cache z IndexedDB: wiersz usunięty na serwerze znika po przeładowaniu', async () => {
    const store = useChatStore()
    vi.mocked(chatCacheMocks.loadRoomCache).mockResolvedValueOnce([
      encryptedRow('c1', t(1), 'stara'),
      encryptedRow('c2', t(2), 'jest'),
    ] as never)
    mocks.messagesList.mockResolvedValueOnce(serverPage([encryptedRow('c2', t(2), 'jest')]) as never)
    await store.loadMessages('r-g1')

    expect(ids(store)).toEqual(['c2'])
  })

  const defer = () => {
    let go!: (v?: unknown) => void
    const p = new Promise((resolve) => (go = resolve))
    return { p, go }
  }
  const chatGlobals = globalThis as { __gate?: (m: unknown) => unknown; __locked?: boolean }
  /** Pokój otwarty z gotową listą i działającym realtime. */
  const open = async (rows: unknown[]) => {
    await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    mocks.messagesList.mockResolvedValueOnce(serverPage(rows) as never)
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    return store
  }

  it('wiadomość live bez klucza przy przybyciu nie zostaje pusta, gdy strona ma ją odszyfrowaną', async () => {
    await spySubscribe()
    const store = useChatStore()
    store.ensureRealtime()
    const key = defer()
    chatGlobals.__locked = true
    mocks.prepareRoom.mockImplementationOnce((async () => {
      await key.p
      return { state: 'ready' as const, version: 1 }
    }) as never)
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([encryptedRow('s1', t(1), 'a'), encryptedRow('s9', t(9), 'tajne')]) as never,
    )
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.(
      live('create', 's9', t(9), { body: '', ciphertext: 'enc:tajne', iv: 'iv', key_version: 1 }),
    )
    chatGlobals.__locked = false
    key.go()
    await loading
    await settle()

    expect(store.messagesByRoom['r-g1']!.map((m) => m.id + ':' + m.body)).toEqual(['s1:a', 's9:tajne'])
  })

  const fail = () => ({ ok: false, error: { kind: 'timeout', message: 'timeout', retryable: true } })

  it('wiadomość live w trakcie odszyfrowania cache nie znika, gdy strona się nie uda', async () => {
    await spySubscribe()
    const store = useChatStore()
    store.ensureRealtime()
    vi.mocked(chatCacheMocks.loadRoomCache).mockResolvedValueOnce([encryptedRow('s1', t(1), 'a')] as never)
    const gate = defer()
    let first = true
    chatGlobals.__gate = () => (first ? ((first = false), gate.p) : undefined)
    mocks.messagesList.mockResolvedValueOnce(fail() as never)
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.(live('create', 's9', t(9)))
    gate.go()
    await loading

    expect(ids(store)).toEqual(['s1', 's9'])
  })

  it('wylogowanie w trakcie odszyfrowania cache: cache nie wraca do stanu', async () => {
    await spySubscribe()
    const store = useChatStore()
    store.ensureRealtime()
    vi.mocked(chatCacheMocks.loadRoomCache).mockResolvedValueOnce([encryptedRow('s1', t(1), 'a')] as never)
    const gate = defer()
    chatGlobals.__gate = () => gate.p
    mocks.messagesList.mockResolvedValueOnce(serverPage([]) as never)
    const loading = store.loadMessages('r-g1')
    await settle()
    store.resetState()
    gate.go()
    await loading

    expect(ids(store)).toEqual([])
  })

  it('starsze wczytanie kończy się pierwsze, nowsze nie udaje się: strona starszego zostaje', async () => {
    await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    const first = holdNextPage()
    const a = store.loadMessages('r-g1')
    await settle()
    const second = holdNextPage()
    const b = store.loadMessages('r-g1')
    await settle()
    first.release(serverPage([serverRow('s1', t(1))]))
    await a
    second.release(fail())
    await b

    expect(ids(store)).toEqual(['s1'])
  })

  it('wskaźnik wczytywania trzyma się do końca ostatniego otwartego żądania', async () => {
    await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    const first = holdNextPage()
    const a = store.loadMessages('r-g1')
    await settle()
    const second = holdNextPage()
    const b = store.loadMessages('r-g1')
    await settle()
    second.release(fail())
    await b
    expect(store.loadingMessages['r-g1']).toBe(true)
    first.release(serverPage([serverRow('s1', t(1))]))
    await a

    expect([ids(store), store.loadingMessages['r-g1']]).toEqual([['s1'], false])
  })

  it('wyjątek w jednym wczytaniu nie zostawia wskaźnika ani nie blokuje drugiego', async () => {
    await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    const first = holdNextPage()
    const a = store.loadMessages('r-g1')
    await settle()
    mocks.messagesList.mockRejectedValueOnce(new Error('boom') as never)
    await expect(store.loadMessages('r-g1')).rejects.toThrow('boom')
    expect(store.loadingMessages['r-g1']).toBe(true)
    first.release(serverPage([serverRow('s1', t(1))]))
    await a

    expect([ids(store), store.loadingMessages['r-g1']]).toEqual([['s1'], false])
  })

  it('onRoomReady: pokój był oczekujący, potem gotowy; nieudane żądanie nie gubi strony', async () => {
    await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    mocks.prepareRoom.mockResolvedValueOnce({ state: 'waiting', version: 0 } as never)
    mocks.messagesList.mockResolvedValueOnce(fail() as never)
    await store.loadMessages('r-g1')
    mocks.messagesList.mockClear()
    mocks.messagesList
      .mockResolvedValueOnce(serverPage([serverRow('s1', t(1))]) as never)
      .mockResolvedValueOnce(fail() as never)
    await store.loadMessages('r-g1')
    await settle()
    await settle()

    expect([mocks.messagesList.mock.calls.length, ids(store)]).toEqual([2, ['s1']])
  })

  it('nowsze wczytanie wraca wcześniej offline: strona starszego zostaje', async () => {
    await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    const first = holdNextPage()
    const a = store.loadMessages('r-g1')
    await settle()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    await store.loadMessages('r-g1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    first.release(serverPage([serverRow('s1', t(1))]))
    await a

    expect(ids(store)).toEqual(['s1'])
  })

  it('wiersz live bez odczytanej treści ustępuje czytelnej wersji ze strony', async () => {
    const store = await open([encryptedRow('s1', t(1), 'a')])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    chatGlobals.__locked = true
    await handlers.chat_messages?.(
      live('create', 's9', t(9), { body: '', ciphertext: 'enc:tajne', iv: 'iv', key_version: 2 }),
    )
    chatGlobals.__locked = false
    held.release(serverPage([encryptedRow('s1', t(1), 'a'), encryptedRow('s9', t(9), 'tajne')]))
    await loading
    await settle()

    expect(store.messagesByRoom['r-g1']!.map((m) => m.id + ':' + m.body)).toEqual(['s1:a', 's9:tajne'])
  })

  it('dociąg zastosowany, spóźniona odpowiedź starszego wczytania nie cofa dociągniętych wierszy', async () => {
    const store = await open([serverRow('s1', t(1))])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]) as never,
    )
    mocks.realtimeOptions.at(-1)!.onReconnected?.()
    await settle()
    await settle()
    await settle()
    const mid = ids(store)
    held.release(serverPage([serverRow('s1', t(1))]))
    await loading

    expect([mid, ids(store)]).toEqual([
      ['s1', 's2'],
      ['s1', 's2'],
    ])
  })

  it('wskaźnik wczytywania należy do nowego wczytania po wylogowaniu', async () => {
    const store = await open([serverRow('s1', t(1))])
    const first = holdNextPage()
    const a = store.loadMessages('r-g1')
    await settle()
    store.resetState()
    const second = holdNextPage()
    const b = store.loadMessages('r-g1')
    await settle()
    first.release(serverPage([serverRow('s1', t(1))]))
    await a
    expect(store.loadingMessages['r-g1']).toBe(true)
    second.release(serverPage([serverRow('s2', t(2))]))
    await b

    expect([ids(store), store.loadingMessages['r-g1']]).toEqual([['s2'], false])
  })

  it('jedna strona: zmieniony wiersz starszy od strony zostaje', async () => {
    const store = await open([serverRow('s1', t(1))])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.(live('create', 's5', t(5)))
    const mid = ids(store)
    held.release(serverPage([serverRow('s10', t(10)), serverRow('s11', t(11))]))
    await loading

    expect([mid, ids(store)]).toEqual([
      ['s1', 's5'],
      ['s5', 's10', 's11'],
    ])
  })

  it('zmiana live starsza od strony nie zostaje: starsze strony ruszają od najstarszego wiersza strony', async () => {
    const store = await open([serverRow('m100', t(100))])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await handlers.chat_messages?.(live('update', 'm5', t(5), { deleted_at: t(200), body: '' }))
    held.release(serverPage([serverRow('m99', t(99)), serverRow('m100', t(100))], 4))
    await loading

    expect(ids(store)).toEqual(['m99', 'm100'])
    mocks.messagesList.mockClear()
    await store.loadOlderMessages('r-g1')
    expect(mocks.messagesList).toHaveBeenCalledWith('r-g1', { perPage: 30, before: t(99) })
  })

  it('odpowiedź POST ankiety w trakcie odszyfrowania strony zostaje', async () => {
    const store = await open([encryptedRow('s1', t(1), 'a')])
    const gate = defer()
    chatGlobals.__gate = () => gate.p
    mocks.messagesList.mockResolvedValueOnce(serverPage([encryptedRow('s1', t(1), 'a')]) as never)
    const loading = store.loadMessages('r-g1')
    await settle()
    mocks.sendPollMessage.mockResolvedValueOnce({
      ok: true,
      data: { ...serverRow('mp', t(9)), type: 'poll', poll: 'p1' },
    } as never)
    await store.createPoll('r-g1', 'q', ['a', 'b'])
    expect(ids(store)).toEqual(['s1', 'mp'])
    gate.go()
    await loading

    expect(ids(store)).toEqual(['s1', 'mp'])
  })

  it('własne usunięcie w trakcie strony nie wraca z pobranej strony', async () => {
    const store = await open([serverRow('s1', t(1)), serverRow('s2', t(2)), serverRow('s3', t(3))])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await store.deleteMessage('s2')
    held.release(serverPage([serverRow('s1', t(1)), serverRow('s2', t(2)), serverRow('s3', t(3))]))
    await loading

    expect(store.messagesByRoom['r-g1']!.map((m) => m.id + (m.deletedAt ? ':del' : ''))).toEqual([
      's1',
      's2:del',
      's3',
    ])
  })

  it('nagrobek sprzed przeładowania zostaje, gdy strona jeszcze go nie zna', async () => {
    const store = await open([serverRow('s1', t(1)), serverRow('s2', t(2))])
    await store.deleteMessage('s2')
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]) as never,
    )
    await store.loadMessages('r-g1')

    expect(store.messagesByRoom['r-g1']!.find((m) => m.id === 's2')?.deletedAt).toBeTruthy()
  })

  it('zatrzymanie w trakcie pobierania strony: odpowiedź nie trafia do stanu ani do cache', async () => {
    const store = await open([serverRow('s1', t(1))])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    store.resetState()
    vi.mocked(chatCacheMocks.saveRoomCache).mockClear()
    held.release(serverPage([serverRow('s1', t(1))]))
    await loading

    expect(ids(store)).toEqual([])
    expect(vi.mocked(chatCacheMocks.saveRoomCache)).not.toHaveBeenCalled()
  })

  it('dwa wczytania pokoju: starsza odpowiedź nie nadpisze nowszej', async () => {
    const store = await open([serverRow('s1', t(1))])
    const first = holdNextPage()
    const a = store.loadMessages('r-g1')
    await settle()
    const second = holdNextPage()
    const b = store.loadMessages('r-g1')
    await settle()
    second.release(serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]))
    await b
    first.release(serverPage([serverRow('s1', t(1))]))
    await a

    expect(ids(store)).toEqual(['s1', 's2'])
    expect(store.loadingMessages['r-g1']).toBe(false)
  })

  it('wczytanie czeka na tożsamość: dociąg bez klucza nie unieważnia późniejszej czytelnej strony', async () => {
    const s = await spySubscribe()
    const store = useChatStore()
    await store.loadRooms()
    store.ensureRealtime()
    const key = defer()
    mocks.init.mockImplementationOnce((async () => {
      await key.p
      return 'ready'
    }) as never)
    chatGlobals.__locked = true
    const page = () => serverPage([encryptedRow('s1', t(1), 'a'), encryptedRow('s2', t(2), 'b')])
    mocks.messagesList.mockResolvedValueOnce(page() as never).mockResolvedValueOnce(page() as never)
    const loading = store.loadMessages('r-g1')
    await settle()
    mocks.realtimeOptions.at(-1)!.onReconnected?.()
    await settle()
    await settle()
    await settle()
    const mid = store.messagesByRoom['r-g1']!.map((m) => m.id + ':' + m.body)
    chatGlobals.__locked = false
    key.go()
    await loading
    await settle()
    await settle()

    expect([mid, store.messagesByRoom['r-g1']!.map((m) => m.id + ':' + m.body)]).toEqual([
      ['s1:', 's2:'],
      ['s1:a', 's2:b'],
    ])
    s.mockRestore()
  })

  it('wczytanie w trakcie czekania na pokój: dociąg nie unieważnia późniejszej nowszej strony', async () => {
    const store = await open([serverRow('s1', t(1))])
    const room = defer()
    mocks.prepareRoom.mockImplementationOnce((async () => {
      await room.p
      return { state: 'ready' as const, version: 1 }
    }) as never)
    const loading = store.loadMessages('r-g1')
    await settle()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]) as never,
    )
    mocks.realtimeOptions.at(-1)!.onReconnected?.()
    await settle()
    await settle()
    await settle()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2)), serverRow('s3', t(3))]) as never,
    )
    room.go()
    await loading

    expect(ids(store)).toEqual(['s1', 's2', 's3'])
  })

  it('plik wysłany w trakcie strony zostaje', async () => {
    const store = await open([serverRow('s1', t(1))])
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    await store.sendFiles('r-g1', [new File(['x'], 'a.pdf', { type: 'application/pdf' })], 'file')
    held.release(serverPage([serverRow('s1', t(1))]))
    await loading

    expect(ids(store)).toEqual(['s1', 'm3'])
  })

  it('wczytanie kończy się w trakcie dociągu: późniejsza zmiana live trafia do dociągu', async () => {
    const rows = [serverRow('s1', t(1)), serverRow('s2', t(2)), serverRow('s3', t(3)), serverRow('s4', t(4))]
    const store = await open(rows)
    const opts = mocks.realtimeOptions.at(-1)!
    const catchUpPage = holdNextPage()
    opts.onReconnected?.()
    await settle()
    await settle()
    const loadPage = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    loadPage.release(fail())
    await loading
    await handlers.chat_messages?.(live('update', 's2', t(2), { body: 'live' }))
    catchUpPage.release(serverPage([serverRow('s1', t(1)), serverRow('s3', t(3))]))
    await settle()
    await settle()

    expect(ids(store)).toContain('s2')
  })

  it('nieudane żądanie kończy wczytywanie i nie zostawia zmian dla następnego', async () => {
    const store = await open([serverRow('s1', t(1), 'stare')])
    mocks.messagesList.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'timeout', message: 'timeout', retryable: true },
    } as never)
    await store.loadMessages('r-g1')
    expect(store.loadingMessages['r-g1']).toBe(false)
    // Zmiana po nieudanym żądaniu nie może wrócić w następnym: strona zaczęła się później.
    await handlers.chat_messages?.(live('update', 's1', t(1), { body: 'live' }))
    const held = holdNextPage()
    const loading = store.loadMessages('r-g1')
    await settle()
    held.release(serverPage([serverRow('s1', t(1), 'page')]))
    await loading

    expect(store.messagesByRoom['r-g1']![0]?.body).toBe('page')
  })

  it('nowsze wczytanie wyprzedza dociąg: piny i reakcje i tak się odświeżają', async () => {
    const store = await open([serverRow('s1', t(1))])
    mocks.pinsList.mockClear()
    mocks.reactionsListByMessage.mockClear()
    const catchUpPage = holdNextPage()
    mocks.realtimeOptions.at(-1)!.onReconnected?.()
    await settle()
    await settle()
    mocks.messagesList.mockResolvedValueOnce(
      serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]) as never,
    )
    await store.loadMessages('r-g1')
    catchUpPage.release(serverPage([serverRow('s1', t(1)), serverRow('s2', t(2))]))
    await settle()
    await settle()

    expect([
      ids(store),
      mocks.pinsList.mock.calls.length,
      mocks.reactionsListByMessage.mock.calls.length > 0,
    ]).toEqual([['s1', 's2'], 1, true])
  })
})

describe('useChatStore: kierunek cofnięcia głosu i reakcji (#762)', () => {
  const offline = () => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  const lastQueued = () => mocks.enqueue.mock.calls.at(-1)?.[0]
  const queuedPayloads = () => mocks.enqueue.mock.calls.map(([input]) => input.payload)
  const ownVote = { id: 'v1', poll: 'p1', user: 'u1', optionId: 'o1' }
  const ownReaction = { id: 'r1', message: 'm1', user: 'u1', emoji: '👍' }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.queueEntries.length = 0
    localStorage.removeItem('ordynariat:web:group-features:v1')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  })

  // Mutacja: gałąź ponowienia bez `undo: true` (dzisiejszy błąd) - test widzi oddanie głosu.
  it('nieudane cofnięcie głosu trafia do kolejki jako cofnięcie', async () => {
    mocks.pollsUnvote.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = useChatStore()
    store.votesByPoll['p1'] = [ownVote]

    await store.votePoll('p1', 'o1')

    expect(mocks.pollsUnvote).toHaveBeenCalledWith('p1', 'o1', 'u1')
    // Ekran od razu pokazuje wybór, który czeka w kolejce.
    expect(store.votesByPoll['p1']).toEqual([])
    expect(lastQueued()).toMatchObject({
      kind: 'chat.poll.vote',
      payload: { poll: 'p1', optionId: 'o1', undo: true },
    })
  })

  // Mutacja: kierunek zawsze „oddaj" - zaznaczona opcja znów dostaje głos.
  it('offline dotknięcie własnego głosu kolejkuje cofnięcie', async () => {
    offline()
    const store = useChatStore()
    store.votesByPoll['p1'] = [ownVote]

    await store.votePoll('p1', 'o1')

    expect(mocks.pollsVote).not.toHaveBeenCalled()
    expect(lastQueued()).toMatchObject({ payload: { poll: 'p1', optionId: 'o1', undo: true } })
  })

  // Mutacja: kierunek tylko z votesByPoll - drugi tap (stan bez zmian) znów oddaje głos.
  it('dwa dotknięcia offline kończą tam, gdzie zaczęły', async () => {
    offline()
    const store = useChatStore()

    await store.votePoll('p1', 'o1')
    await store.votePoll('p1', 'o1')

    expect(queuedPayloads()).toEqual([
      { poll: 'p1', optionId: 'o1' },
      { poll: 'p1', optionId: 'o1', undo: true },
    ])
  })

  // Mutacja: pominięcie wpisu kolejki przy kierunku - trzeci tap byłby cofnięciem.
  it('trzy dotknięcia offline kończą jednym głosem', async () => {
    offline()
    const store = useChatStore()

    await store.votePoll('p1', 'o1')
    await store.votePoll('p1', 'o1')
    await store.votePoll('p1', 'o1')

    expect(queuedPayloads()).toEqual([
      { poll: 'p1', optionId: 'o1' },
      { poll: 'p1', optionId: 'o1', undo: true },
      { poll: 'p1', optionId: 'o1' },
    ])
  })

  // Mutacja: gałąź ponowienia reakcji bez `undo: true` - test widzi dodanie reakcji.
  it('nieudane cofnięcie reakcji trafia do kolejki jako cofnięcie', async () => {
    mocks.reactionsToggle.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    const store = useChatStore()
    store.reactionsByMessage['m1'] = [ownReaction]

    await store.toggleReaction('m1', '👍')

    expect(lastQueued()).toMatchObject({
      kind: 'chat.reaction.toggle',
      payload: { message: 'm1', emoji: '👍', undo: true },
    })
  })

  // Mutacja: kierunek zawsze „dodaj" - własna reakcja nie zostaje cofnięta.
  it('offline dotknięcie własnej reakcji kolejkuje cofnięcie, a dwa dotknięcia wracają do stanu', async () => {
    offline()
    const store = useChatStore()
    store.reactionsByMessage['m1'] = [ownReaction]

    await store.toggleReaction('m1', '👍')
    await store.toggleReaction('m1', '👍')

    expect(queuedPayloads()).toEqual([
      { message: 'm1', emoji: '👍', undo: true },
      { message: 'm1', emoji: '👍' },
    ])
  })
})

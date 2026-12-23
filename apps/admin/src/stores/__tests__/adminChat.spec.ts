import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminChatStore } from '../chat'

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  /** #715: opcje każdego klienta realtime, żeby test mógł zasymulować utratę i powrót połączenia. */
  realtimeOptions: [] as {
    onReconnected?: () => void
    onFirstSubscribed?: () => void
    onStatusChange?: (connected: boolean) => void
  }[],
  /** Trasa, z której store czyta otwarty pokój. */
  currentRoute: {
    value: { name: 'admin-chat-room', params: { roomId: 'r-g1' } } as {
      name: string
      params: Record<string, string>
    },
  },
  /** ADR-0117: czat wyłączony dla aktywnej pielgrzymki. */
  chatDisabled: false,
  pinsList: vi.fn(async (_room: string) => ({ ok: true as boolean, data: [] as { id: string }[] })),
  reactionsList: vi.fn(async (_id: string) => ({ ok: true as boolean, data: [] as { id: string }[] })),
  /** #715: dociąg sprawdzeń obecności - test liczy żądania. */
  attendanceList: vi.fn(async (_room: string) => ({ ok: true as boolean, data: [] })),
  messagesList: vi.fn(async (roomId: string) => ({
    ok: true,
    data: mocks.sharedRooms.has(roomId)
      ? {
          page: 1,
          perPage: 30,
          totalItems: 1,
          totalPages: 1,
          items: [
            {
              id: 'm-sys',
              room: roomId,
              author: 'u-adm',
              authorName: 'Organizator',
              body: 'Udostępniono historię',
              type: 'system',
              systemKind: 'history_shared',
              attachments: [],
              linkUrls: [],
              pilgrimage: 'pg1',
              group: 'g1',
              dmParticipants: [],
              mentions: [],
            },
          ],
        }
      : { page: 1, perPage: 30, totalItems: 0, totalPages: 0, items: [] },
  })),
  pollsCreate: vi.fn(),
  pollsGet: vi.fn(async (_poll: string) => ({
    ok: true as boolean,
    data: {
      id: 'p1',
      room: 'r-g1',
      author: 'u2',
      question: 'Kto jedzie?',
      options: [{ id: 'o1', label: 'Tak' }],
      multi: false,
      created: '2026-08-15T10:00:00Z',
    },
  })),
  sendPollMessage: vi.fn(),
  prepareRoom: vi.fn(async (_room: string) => ({ state: 'ready' as const, version: 1 })),
  mgList: vi.fn(async (_room: string) => ({
    ok: true as boolean,
    data: [{ id: 'g1', room: 'r1', tag: 'autokar-1', members: ['u2'] }],
  })),
  mgCreate: vi.fn(async (i: { room: string; tag: string; members: string[] }) => ({
    ok: true as boolean,
    data: { id: 'g2', ...i },
  })),
  mgRemove: vi.fn(async (_id: string) => ({ ok: true as boolean, data: undefined })),
  messagesRemove: vi.fn(async (_id: string) => ({ ok: true as boolean, data: undefined })),
  sendText: vi.fn(),
  activeId: 'pg1',
  attendanceCreate: vi.fn(),
  sendWithFiles: vi.fn(async (p: { room: string }) => ({
    ok: true as const,
    data: {
      id: 'm-file',
      room: p.room,
      author: 'u-adm',
      authorName: 'Organizator',
      body: '',
      type: 'file' as const,
      attachments: ['file0_abcdefghij.bin'],
      linkUrls: [],
      pilgrimage: 'pg1',
      group: 'g1',
      dmParticipants: [],
      mentions: [],
    },
  })),
  roomsList: vi.fn(async (pid: string) => ({
    ok: true,
    data:
      pid === 'pg1'
        ? [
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
              id: 'r-g2',
              pilgrimage: 'pg1',
              group: 'g2',
              roomType: 'group',
              dmParticipants: [],
              name: 'Grupa Czerwona',
              lastMessageAt: '2026-08-15T11:00:00Z',
            },
          ]
        : [
            {
              id: 'r-pg2',
              pilgrimage: 'pg2',
              roomType: 'pilgrimage',
              dmParticipants: [],
              name: 'Pielgrzymka 2',
              lastMessageAt: '2026-08-16T08:00:00Z',
            },
          ],
  })),
  dirList: vi.fn(async () => ({
    ok: true,
    data: {
      items: [
        {
          userId: 'u-p1',
          displayName: 'Maria Z.',
          roleLabel: 'Pielgrzym',
          groupId: 'g1',
          groupName: 'Grupa Biała',
          isStaff: false,
        },
      ],
      pilgrimagePhone: '+48500100200',
      groupPhones: { g1: '+48500300400' },
    },
  })),
  sharedRooms: new Set<string>(),
  shareHistory: vi.fn(async (roomId: string) => {
    mocks.sharedRooms.add(roomId)
    return {
      ok: true,
      data: { ok: true, messageId: 'm-sys', count: 1 },
    }
  }),
}))

vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()
  /** Pliki przekazane do `encrypt` (ADR-0062), w kolejności wywołań. */
  const encryptedFiles: unknown[][] = ((globalThis as { __encryptedFiles?: unknown[][] }).__encryptedFiles ??=
    [])
  /** Silnik E2E z atrapą kryptografii (ADR-0060): bez sieci i IndexedDB. */
  class FakeE2ee {
    init = async () => 'ready' as const
    prepareRoom = (room: string) => mocks.prepareRoom(room)
    encrypt = async (_room: string, text: string, files: unknown[] = []) => {
      encryptedFiles.push(files)
      return { ciphertext: `enc:${text}`, iv: 'iv', keyVersion: 1 }
    }
    decrypt = async (_room: string, m: { ciphertext?: string; body?: string }) =>
      m.ciphertext === 'nokey' ? '' : m.ciphertext ? m.ciphertext.replace(/^enc:/, '') : (m.body ?? '')
    decryptContent = async (room: string, m: { ciphertext?: string; body?: string }) => ({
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
      super(opts)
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
      rooms: { listByPilgrimage: mocks.roomsList },
      messages: {
        remove: mocks.messagesRemove,
        list: mocks.messagesList,
        sendText: mocks.sendText,
        sendWithFiles: mocks.sendWithFiles,
        sendPollMessage: mocks.sendPollMessage,
      },
      attendance: { create: mocks.attendanceCreate, list: mocks.attendanceList },
      reactions: { listByMessage: mocks.reactionsList, toggle: vi.fn() },
      polls: {
        get: mocks.pollsGet,
        votes: vi.fn(async () => ({ ok: false, error: { message: 'brak' } })),
        create: mocks.pollsCreate,
        vote: vi.fn(),
        unvote: vi.fn(),
      },
      mentionGroups: { listByRoom: mocks.mgList, create: mocks.mgCreate, remove: mocks.mgRemove },
      pins: { listByRoom: mocks.pinsList, create: vi.fn(), remove: vi.fn() },
      prefs: { listByUser: vi.fn(async () => ({ ok: true, data: [] })), setMuted: vi.fn() },
      directory: {
        list: mocks.dirList,
        openDirect: vi.fn(),
        shareHistory: mocks.shareHistory,
      },
    }),
  }
})

vi.mock('../adminSession', () => ({
  adminClient: { url: 'http://localhost:8090', authToken: 'tok-adm', fileUrl: () => '' },
  useAdminSessionStore: () => ({
    token: 'tok-adm',
    userId: 'u-adm',
    user: { id: 'u-adm', role: 'admin', name: 'Organizator' },
    isStaff: true,
    logout: mocks.logout,
  }),
}))

vi.mock('../adminContext', () => ({
  useAdminContextStore: () => ({
    get activeId() {
      return mocks.activeId
    },
    get active() {
      return {
        id: mocks.activeId,
        name: mocks.activeId === 'pg1' ? 'Pielgrzymka 1' : 'Pielgrzymka 2',
        chatDisabled: mocks.chatDisabled,
      }
    },
  }),
}))

vi.mock('@/router', () => ({
  router: { currentRoute: mocks.currentRoute },
}))

describe('useAdminChatStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.activeId = 'pg1'
    mocks.sharedRooms.clear()
    vi.clearAllMocks()
  })

  it('ładuje wszystkie grupy pielgrzymki, resetuje stan po zmianie kontekstu i udostępnia historię', async () => {
    const store = useAdminChatStore()
    await store.loadRooms()
    await store.loadDirectory()

    expect(store.rooms).toHaveLength(2)
    expect(store.officialPhoneForRoom(store.rooms[0])).toBe('+48500300400')

    await store.shareHistory('r-g1', 'Nowy uczestnik')
    expect(mocks.shareHistory).toHaveBeenCalledWith('r-g1', { recipientName: 'Nowy uczestnik' })
    expect(store.messagesByRoom['r-g1']?.some((m) => m.type === 'system')).toBe(true)

    mocks.activeId = 'pg2'
    await store.loadRooms()
    expect(store.rooms).toHaveLength(1)
    expect(store.rooms[0]?.pilgrimage).toBe('pg2')
    expect(store.messagesByRoom['r-g1']).toBeUndefined()
  })

  it('szyfruje załączniki (ADR-0062): na serwer tylko file<i>.bin, koperta z nazwą i kluczem', async () => {
    const store = useAdminChatStore()
    await store.loadRooms()
    const pdf = new File(['%PDF-1.4'], 'komunikat.pdf', { type: 'application/pdf' })
    const res = await store.sendFiles('r-g1', [pdf], 'file', '')
    expect(res.ok).toBe(true)
    const sent = mocks.sendWithFiles.mock.calls.at(-1)![0] as unknown as {
      files: File[]
      type: string
      cipher?: unknown
    }
    expect(sent.type).toBe('file')
    expect(sent.cipher).toBeDefined()
    expect(sent.files.map((f) => f.name)).toEqual(['file0.bin'])
    const local = store.messagesByRoom['r-g1']?.find((m) => m.id === 'm-file')
    expect(local?.encryptedFiles?.[0]).toMatchObject({ id: 'file0', name: 'komunikat.pdf' })
  })

  // ADR-0063: moderacja w panelu — nagrobek lokalnie po zgodzie serwera.
  it('grupy wzmianek: ładuje, tworzy i usuwa (ADR-0063)', async () => {
    const store = useAdminChatStore()
    await store.loadMentionGroups('r1')
    expect(store.mentionGroupsByRoom['r1']?.map((g) => g.tag)).toEqual(['autokar-1'])
    expect((await store.createMentionGroup('r1', { tag: 'autokar-2', members: ['u3'] })).ok).toBe(true)
    expect(store.mentionGroupsByRoom['r1']?.map((g) => g.tag)).toEqual(['autokar-1', 'autokar-2'])
    await store.deleteMentionGroup('r1', 'g1')
    expect(store.mentionGroupsByRoom['r1']?.map((g) => g.id)).toEqual(['g2'])
  })

  it('deleteMessage zamienia wiadomość w nagrobek', async () => {
    const store = useAdminChatStore()
    store.messagesByRoom['r1'] = [
      {
        id: 'm-x',
        room: 'r1',
        author: 'u2',
        authorName: 'Anna N.',
        body: 'Tajne',
        ciphertext: 'Y3Q=',
        type: 'text',
        attachments: ['file0.bin'],
        linkUrls: [],
        pilgrimage: 'pg1',
        dmParticipants: [],
        mentions: [],
      },
    ]
    const res = await store.deleteMessage('m-x')
    expect(res.ok).toBe(true)
    expect(mocks.messagesRemove).toHaveBeenCalledWith('m-x')
    expect(store.messagesByRoom['r1']?.[0]).toMatchObject({ body: '', attachments: [] })
    expect(store.messagesByRoom['r1']?.[0]?.deletedAt).toBeTruthy()
    expect(store.messagesByRoom['r1']?.[0]?.ciphertext).toBeUndefined()
  })

  describe('odpowiedź serwera nie dochodzi na czas (#809)', () => {
    const slow = { ok: false, error: { kind: 'network', message: 'Brak połączenia', retryable: true } }
    const sent = { ok: true, data: { id: 'm-new', room: 'r-g1', created: '2026-08-15T10:00:00Z' } }
    const keys = (): unknown[] => mocks.sendText.mock.calls.map(([input]) => input.idempotencyKey)
    const ciphers = (): unknown[] => mocks.sendText.mock.calls.map(([input]) => input.cipher)

    beforeEach(() => mocks.sendText.mockReset())

    it('ponawia raz z tym samym kluczem i szyfrogramem', async () => {
      mocks.sendText.mockResolvedValueOnce(slow).mockResolvedValueOnce(sent)
      const store = useAdminChatStore()
      await store.loadRooms()
      expect((await store.sendText('r-g1', 'Zbiórka o 8')).ok).toBe(true)
      expect(keys()).toHaveLength(2)
      expect(keys()[0]).toBeTruthy()
      expect(new Set(keys()).size).toBe(1)
      expect(new Set(ciphers()).size).toBe(1)
    })

    it('ta sama treść wysłana jeszcze raz ma ten sam klucz, a następna wiadomość nowy', async () => {
      mocks.sendText.mockResolvedValueOnce(slow).mockResolvedValueOnce(slow).mockResolvedValue(sent)
      const store = useAdminChatStore()
      await store.loadRooms()
      expect((await store.sendText('r-g1', 'Zbiórka o 8')).ok).toBe(false)
      expect((await store.sendText('r-g1', 'Zbiórka o 8')).ok).toBe(true)
      expect(new Set(keys()).size).toBe(1)
      await store.sendText('r-g1', 'Zbiórka o 8')
      expect(new Set(keys()).size).toBe(2)
    })

    it('ankieta i jej wiadomość mają jeden klucz, także po ponowieniu', async () => {
      mocks.pollsCreate.mockClear()
      mocks.sendPollMessage.mockClear()
      mocks.pollsCreate.mockResolvedValueOnce(slow).mockResolvedValueOnce({ ok: true, data: { id: 'p1' } })
      mocks.sendPollMessage.mockResolvedValueOnce(sent)
      const store = useAdminChatStore()
      await store.loadRooms()
      await store.createPoll('r-g1', 'Kiedy?', ['Rano', 'Wieczorem'])
      const used = [...mocks.pollsCreate.mock.calls, ...mocks.sendPollMessage.mock.calls].map(
        ([input]) => (input as { idempotencyKey?: string }).idempotencyKey,
      )
      expect(used).toHaveLength(3)
      expect(used[0]).toBeTruthy()
      expect(new Set(used).size).toBe(1)
    })
  })

  it('połączenie na żywo nie wraca przy wyłączonym czacie (#810)', () => {
    const store = useAdminChatStore()
    const before = mocks.realtimeOptions.length
    mocks.chatDisabled = true
    try {
      store.ensureRealtime()
      expect(mocks.realtimeOptions).toHaveLength(before)
    } finally {
      mocks.chatDisabled = false
    }
  })

  it('odmowa czatu przy wysyłce pokazuje komunikat serwera zamiast ogólnego braku uprawnień', async () => {
    mocks.sendText.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    })
    const store = useAdminChatStore()
    await store.loadRooms()

    const res = await store.sendText('r-g1', 'Nie dojdzie')

    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.message).toBe('Czat jest wyłączony w tej pielgrzymce.')
  })

  it('odmowa czatu przy pliku i sprawdzeniu obecności też mówi o wyłączonym czacie', async () => {
    const refused = {
      ok: false as const,
      error: {
        kind: 'forbidden',
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    }
    mocks.sendWithFiles.mockResolvedValueOnce(refused as never)
    mocks.attendanceCreate.mockResolvedValueOnce(refused as never)
    const store = useAdminChatStore()
    await store.loadRooms()

    const file = await store.sendFiles(
      'r-g1',
      [new File(['x'], 'a.pdf', { type: 'application/pdf' })],
      'file',
    )
    const check = await store.createAttendance({ room: 'r-g1', title: 'Zbiórka', deadline: '', userIds: [] })

    for (const res of [file, check]) {
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error.message).toBe('Czat jest wyłączony w tej pielgrzymce.')
    }
  })

  it('inny komunikat serwera przy 403 nie zastępuje ogólnego tekstu', async () => {
    mocks.sendText.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'forbidden',
        message: 'Brak uprawnień do tej operacji.',
        serverMessage: 'Pole jest zablokowane.',
      },
    })
    const store = useAdminChatStore()
    await store.loadRooms()

    const res = await store.sendText('r-g1', 'Nie dojdzie')

    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.message).toBe('Brak uprawnień do tej operacji.')
  })

  it('ankieta: SSE create przed odpowiedzią POST nie dubluje wiadomości (#364)', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })
    const store = useAdminChatStore()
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

  it('dekoduje zdarzenia SSE chat_messages w panelu admina przez toChatMessage', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })

    const store = useAdminChatStore()
    await store.loadRooms()
    store.ensureRealtime()

    await handlers.chat_messages?.({
      action: 'create',
      record: {
        id: 'm-adm-sse',
        room: 'r-g1',
        author: 'u2',
        author_name: 'Anna Nowak',
        body: 'Pytanie z SSE',
        type: 'text',
        pilgrimage: 'pg1',
        created: '2026-08-15 14:00:00.000Z',
      },
    })

    const msg = store.messagesByRoom['r-g1']?.find((m) => m.id === 'm-adm-sse')
    expect(msg?.authorName).toBe('Anna Nowak')
    expect(msg?.created).toBe('2026-08-15T14:00:00.000Z')
    subSpy.mockRestore()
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
    const store = useAdminChatStore()
    await store.loadMessages('r-g1')
    await vi.waitFor(() => expect(store.e2eeRoomState['r-g1']).toBe('ready'))
  })

  it('SSE: zaszyfrowany załącznik bez klucza (rotacja) dociąga klucze pokoju w panelu', async () => {
    const { RealtimeClient } = await import('@ordynariat/api-client')
    const handlers: Record<string, (ev: { action: string; record: unknown }) => unknown> = {}
    const subSpy = vi.spyOn(RealtimeClient.prototype, 'subscribe').mockImplementation((topic, cb) => {
      handlers[topic] = cb
      return () => {}
    })
    const store = useAdminChatStore()
    await store.loadRooms()
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()

    await handlers.chat_messages?.({
      action: 'create',
      record: {
        id: 'm-adm-file',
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
        created: '2026-08-15 14:00:00.000Z',
      },
    })
    await new Promise((r) => setTimeout(r, 0))

    expect(mocks.prepareRoom).toHaveBeenCalledWith('r-g1')
    subSpy.mockRestore()
  })

  it.each([
    [403, 0, 2],
    [401, 1, 1],
  ])('odmowa realtime %i: wylogowania %i, połączenia %i', async (status, logouts, connections) => {
    mocks.logout.mockClear()
    const fetchMock = vi.fn(async () => new Response('{}', { status }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const store = useAdminChatStore()
      store.ensureRealtime()
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mocks.logout).toHaveBeenCalledTimes(logouts)
      // Po 403 kolejne wejście w czat może połączyć się od nowa.
      store.ensureRealtime()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(fetchMock).toHaveBeenCalledTimes(connections)
      store.stopRealtime()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('useAdminChatStore: dociąg po ponownym połączeniu (#715)', () => {
  const defaultMessagesList = mocks.messagesList.getMockImplementation()

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.realtimeOptions.length = 0
    mocks.chatDisabled = false
    mocks.activeId = 'pg1'
    mocks.currentRoute.value = { name: 'admin-chat-room', params: { roomId: 'r-g1' } }
    // Klient realtime startuje, ale jego żądanie wisi: testy sprawdzają tylko dociąg po ponownym połączeniu.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
  })

  afterEach(() => {
    useAdminChatStore().stopRealtime()
    if (defaultMessagesList) mocks.messagesList.mockImplementation(defaultMessagesList)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  /** Ponowne połączenie tak, jak zgłasza je klient realtime po udanej subskrypcji. */
  const reconnect = () => mocks.realtimeOptions.at(-1)?.onReconnected?.()

  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  const row = (id: string, created: string, body = id) => ({
    id,
    room: 'r-g1',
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

  const page = (itemsAsc: ReturnType<typeof row>[], totalPages = 1) => ({
    ok: true as const,
    data: {
      page: 1,
      perPage: 30,
      totalItems: itemsAsc.length,
      totalPages,
      items: [...itemsAsc].reverse(),
    },
  })

  const ids = (store: ReturnType<typeof useAdminChatStore>) =>
    (store.messagesByRoom['r-g1'] ?? []).map((m) => m.id)

  const m1 = row('m1', '2026-08-15T09:00:00Z')
  const m2 = row('m2', '2026-08-15T10:00:00Z')
  const m3 = row('m3', '2026-08-15T11:00:00Z')

  it('ponowne połączenie dociąga listę pokoi i otwarty pokój: bez duplikatów, starsze zostają, pin/relacje dociągnięte', async () => {
    const store = useAdminChatStore()
    mocks.messagesList.mockResolvedValueOnce(page([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    mocks.roomsList.mockClear()
    mocks.pinsList.mockClear()
    mocks.reactionsList.mockClear()
    mocks.messagesList.mockImplementation((async () =>
      page([row('m3', m3.created, 'poprawiona'), row('m4', '2026-08-15T12:00:00Z')])) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()
    await settle()

    const list = store.messagesByRoom['r-g1'] ?? []
    expect(list.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(new Set(list.map((m) => m.id)).size).toBe(list.length)
    expect(list.find((m) => m.id === 'm3')?.body).toBe('poprawiona')
    expect(mocks.roomsList).toHaveBeenCalledTimes(1)
    expect(mocks.pinsList).toHaveBeenCalledWith('r-g1')
    // Reakcje tylko dla najnowszej strony (#715), nie dla całej historii.
    expect(mocks.reactionsList).toHaveBeenCalledWith('m4')
    expect(mocks.reactionsList).not.toHaveBeenCalledWith('m1')
  })

  it('pierwsza subskrypcja dociąga też ankiety i piny otwartego pokoju (#810)', async () => {
    const store = useAdminChatStore()
    mocks.messagesList.mockResolvedValueOnce(page([m1]) as never)
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    const pollRow = { ...row('m-poll', '2026-08-15T12:00:00Z', 'Kto jedzie?'), type: 'poll', poll: 'p1' }
    mocks.messagesList.mockResolvedValueOnce(page([m1, pollRow]) as never)
    mocks.pollsGet.mockClear()
    mocks.pinsList.mockClear()
    mocks.realtimeOptions.at(-1)?.onFirstSubscribed?.()
    await vi.waitFor(() => expect(ids(store)).toEqual(['m1', 'm-poll']))
    await vi.waitFor(() => expect(mocks.pollsGet).toHaveBeenCalledWith('p1'))
    expect(mocks.pinsList).toHaveBeenCalledWith('r-g1')
  })

  it('dziura większa niż strona: strony idą wstecz do najnowszej znanej wiadomości', async () => {
    const store = useAdminChatStore()
    mocks.messagesList.mockResolvedValueOnce(page([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    const gap = Array.from({ length: 9 }, (_, i) =>
      row(`m${i + 4}`, `2026-08-15T${String(12 + i).padStart(2, '0')}:00:00Z`),
    )
    mocks.messagesList.mockImplementation((async (_room: string, opts?: { before?: string }) =>
      opts?.before ? page([m1, m2, m3]) : page(gap, 2)) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m1', 'm2', 'm3', ...gap.map((m) => m.id)])
    // Kursor obejmuje czas najstarszego wiersza (+1 ms): API filtruje ścisłym `created <`.
    const inclusive = new Date(Date.parse(String(gap[0]!.created)) + 1).toISOString()
    expect(mocks.messagesList).toHaveBeenLastCalledWith('r-g1', {
      perPage: 30,
      before: inclusive,
    })
  })

  it('serwer nie łączy się ze znaną listą: lista zastępuje się najnowszą stroną, bez dziury', async () => {
    const store = useAdminChatStore()
    mocks.messagesList.mockResolvedValueOnce(page([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    mocks.messagesList.mockImplementation((async () =>
      page([row('m7', '2026-08-15T15:00:00Z'), row('m8', '2026-08-15T16:00:00Z')])) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m7', 'm8'])
  })

  it('zatrzymanie realtime w trakcie dociągu: odpowiedź po wylogowaniu nie trafia do stanu', async () => {
    const store = useAdminChatStore()
    mocks.messagesList.mockResolvedValueOnce(page([m1, m2, m3]) as never)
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
    release(page([m3, row('m4', '2026-08-15T12:00:00Z')]))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m1', 'm2', 'm3'])
  })

  it('odpowiedź dla pokoju, który nie jest już otwarty, jest pomijana', async () => {
    const store = useAdminChatStore()
    mocks.messagesList.mockResolvedValueOnce(page([m1, m2, m3]) as never)
    await store.loadMessages('r-g1')
    let release!: (value: unknown) => void
    const held = new Promise((resolve) => {
      release = resolve
    })
    mocks.messagesList.mockImplementation((() => held) as never)

    store.ensureRealtime()
    reconnect()
    await settle()
    mocks.currentRoute.value = { name: 'admin-chat-room', params: { roomId: 'r-dm1' } }
    release(page([m3, row('m4', '2026-08-15T12:00:00Z')]))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['m1', 'm2', 'm3'])
    expect(store.messagesByRoom['r-dm1']).toBeUndefined()
  })

  it('przy wyłączonym czacie pielgrzymki ponowne połączenie nie wysyła żadnego żądania (ADR-0117)', async () => {
    const store = useAdminChatStore()
    store.ensureRealtime()
    mocks.chatDisabled = true
    reconnect()
    await settle()

    expect(mocks.roomsList).not.toHaveBeenCalled()
    expect(mocks.messagesList).not.toHaveBeenCalled()
  })

  it('utrata połączenia, wyłączenie czatu, powrót: zero żądań wiadomości i żadnego oczekującego ponowienia', async () => {
    vi.useFakeTimers()
    try {
      const store = useAdminChatStore()
      mocks.messagesList.mockResolvedValueOnce(page([m1, m2, m3]) as never)
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const opts = mocks.realtimeOptions.at(-1)!
      // Timer nagłówków realtime (fetch testu wisi) - nie rośnie przez dociąg.
      const base = vi.getTimerCount()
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
      expect(vi.getTimerCount()).toBe(base + 1)

      mocks.chatDisabled = true // czat wyłączony
      opts.onStatusChange?.(true) // połączenie wróciło
      opts.onReconnected?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(base)

      await vi.advanceTimersByTimeAsync(2500)
      expect(mocks.messagesList).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('kilka ponownych połączeń pod rząd: jeden przebieg w toku i co najwyżej jeden oczekujący', async () => {
    const store = useAdminChatStore()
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

    release(page([row('m4', '2026-08-15T12:00:00Z')]))
    await settle()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(2)
    expect(mocks.roomsList).toHaveBeenCalledTimes(2)
  })

  it('lista pokoi wczytana po zatrzymaniu realtime nie wraca do stanu', async () => {
    const store = useAdminChatStore()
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

  it('lista pokoi dla pielgrzymki, która przestała być aktywna, jest pomijana', async () => {
    const store = useAdminChatStore()
    let releaseRooms!: (value: unknown) => void
    mocks.roomsList.mockImplementationOnce(
      (() => new Promise((resolve) => (releaseRooms = resolve))) as never,
    )

    store.ensureRealtime()
    reconnect()
    await settle()
    mocks.activeId = 'pg2'
    releaseRooms({ ok: true, data: [{ id: 'r-stale' }] })
    await settle()

    expect(store.rooms).toEqual([])
  })

  /** Czas ISO rosnący z numerem wiadomości - kolejność listy jest kolejnością czasu. */
  const T = (n: number): string => new Date(Date.UTC(2026, 7, 15, 9, 0, 0) + n * 1000).toISOString()
  const range = (a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, i) => row(`s${a + i}`, T(a + i)))
  /** Serwer z prawdziwą semantyką: malejąco po czasie (remis: id malejąco), ścisłe `before`, 30 na stronę. */
  const serverOf =
    (rows: ReturnType<typeof row>[]) =>
    async (_room?: string, opts: { before?: string } = {}) => {
      // PocketBase trzyma `created` jako tekst ze spacją, a repozytorium normalizuje `before` do tej postaci (#715).
      const key = (r: ReturnType<typeof row>) => String(r.created).replace('T', ' ')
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
    const store = useAdminChatStore()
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

  it('wiadomość live w trakcie dociągu zachowuje kolejność czasu', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (value: unknown) => void
    mocks.messagesList.mockImplementationOnce((() => new Promise((resolve) => (release = resolve))) as never)

    reconnect()
    await settle()
    await liveCreate(6)
    release(page(range(1, 5)))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6'])
    s.mockRestore()
  })

  it('nagrobek z realtime w trakcie strony nie wraca do treści', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    release(page(range(1, 4)))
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
      const store = useAdminChatStore()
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
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 30)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockClear()
    mocks.reactionsList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 330)))

    reconnect()
    await settle()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(5)
    expect(mocks.reactionsList).toHaveBeenCalledTimes(30)
    expect(ids(store)).toHaveLength(30)
    expect(ids(store).at(-1)).toBe('s330')

    // Drugi dociąg to nowy przebieg: reakcje najnowszej strony odświeżają się jeszcze raz.
    reconnect()
    await settle()
    await settle()
    expect(mocks.reactionsList).toHaveBeenCalledTimes(60)
    s.mockRestore()
  })

  it('start offline: po powrocie zasięgu dociąg wczytuje pokój', async () => {
    const s = await spySubscribe()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
    const rows = [...Array.from({ length: 10 }, (_, i) => row(`s${i + 1}`, T(i - 10))), row('s11', T(20))]
    mocks.messagesList.mockImplementation(serverOf(rows))
    await store.loadMessages('r-g1')

    const all = [
      ...rows,
      row('s12', T(20)),
      row('s13', T(20)),
      ...Array.from({ length: 28 }, (_, i) => row(`s${i + 14}`, T(21 + i))),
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
    const store = useAdminChatStore()
    // Kotwica na dole historii. W pełnej historii s5 i s6 mają ten sam czas, a granica
    // pierwszej strony wypada między s6 i s5 - ostatnie dwie mają różne czasy, więc brak
    // remisu nie dowodzi, że na następnej stronie nie ma kolejnej wiadomości z tego czasu.
    mocks.messagesList.mockImplementation(serverOf([row('s1', T(1))]))
    await store.loadMessages('r-g1')
    const all = Array.from({ length: 35 }, (_, i) => row(`s${i + 1}`, i + 1 === 6 ? T(5) : T(i + 1)))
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
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()
    mocks.attendanceList.mockClear()
    const rotated = {
      ...row('s4', T(4)),
      body: '',
      ciphertext: 'nokey',
      iv: 'iv',
      keyVersion: 2,
    }
    const attendance = {
      ...row('s5', T(5)),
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
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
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

  it('udane wczytanie najnowszej strony resetuje kotwicę dociągu', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
    store.ensureRealtime()
    mocks.realtimeOptions.at(-1)?.onStatusChange?.(false)
    mocks.messagesList.mockImplementation(serverOf(range(1, 100)))

    reconnect()
    await settle()
    await settle()

    expect(mocks.messagesList).toHaveBeenCalledTimes(4)
    s.mockRestore()
  })

  it('live zmiana w trakcie strony nie jest nadpisana pobranym wierszem', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    release(page(range(1, 3)))
    await settle()
    await settle()

    expect(store.messagesByRoom['r-g1']?.find((m) => m.id === 's3')?.body).toBe('live')
    s.mockRestore()
  })

  it('live usunięcie w trakcie strony nie wraca z pobranej strony', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    let release!: (v: unknown) => void
    mocks.messagesList.mockImplementationOnce(() => new Promise((r) => (release = r)) as never)

    reconnect()
    await settle()
    await handlers.chat_messages?.({ action: 'delete', record: { id: 's3', room: 'r-g1' } })
    release(page(range(1, 3)))
    await settle()
    await settle()

    expect(ids(store)).toEqual(['s1', 's2'])
    s.mockRestore()
  })

  it('zastąpienie listy zachowuje zmiany live i wiadomości nowsze od strony', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    mocks.sendText.mockResolvedValueOnce({ ok: true, data: row('s500', T(500), 'moja') })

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

  it('zatrzymanie realtime kończy pracowników reakcji: bez nowych żądań po wylogowaniu', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.messagesList.mockImplementation(serverOf(range(1, 330)))
    let release: (() => void)[] = []
    mocks.reactionsList.mockImplementation(
      () => new Promise((r) => release.push(() => r({ ok: true, data: [] }))) as never,
    )
    try {
      reconnect()
      await settle()
      const inFlight = mocks.reactionsList.mock.calls.length
      expect(inFlight).toBe(4)
      store.stopRealtime()
      for (let round = 0; round < 40 && release.length; round += 1) {
        const waiting = release
        release = []
        waiting.forEach((done) => done())
        await settle()
      }
      expect(mocks.reactionsList.mock.calls.length).toBe(inFlight)
    } finally {
      mocks.reactionsList.mockImplementation(async () => ({ ok: true, data: [] }))
    }
    s.mockRestore()
  })

  it('zatrzymanie realtime anuluje oczekujące ponowienie dociągu', async () => {
    vi.useFakeTimers()
    try {
      const s = await spySubscribe()
      const store = useAdminChatStore()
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
      const store = useAdminChatStore()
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
    const store = useAdminChatStore()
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

  it('reakcje wiadomości z przerwy są odświeżane także wtedy, gdy były już znane', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    await store.loadReactions('s3')
    mocks.reactionsList.mockClear()
    mocks.messagesList.mockImplementation(serverOf(range(1, 5)))

    reconnect()
    await settle()
    await settle()

    expect(mocks.reactionsList).toHaveBeenCalledWith('s3')
    s.mockRestore()
  })

  it('zaszyfrowany plik bez podpisu nie jest wiadomością bez klucza', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
    await store.loadMessages('r-g1')
    store.ensureRealtime()
    mocks.prepareRoom.mockClear()
    const fileNoCaption = {
      ...row('s4', T(4)),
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

  it('pierwsze online nie liczy kotwicy: 200 live i przerwa jednej wiadomości to jedno żądanie', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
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

  it('druga utrata odświeża reakcje znanych wiadomości', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    mocks.reactionsList.mockImplementation((async (id: string) => ({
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

  it('zastąpienie: zmieniony live stary wiersz nie zostaje poza najnowszą stroną (bez dziury)', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
    mocks.messagesList.mockImplementation(serverOf([row('s335', T(335).replace('T', ' '))]))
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

  it('pusta lista przy utracie i koniec historii: cała dociągnięta historia zostaje', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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

  it('online bez wcześniejszej utraty: kotwica z bieżącej listy, live jej nie przesuwa', async () => {
    const s = await spySubscribe()
    const store = useAdminChatStore()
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
    const store = useAdminChatStore()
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

  describe('przeładowanie pokoju w trakcie zmian (#770)', () => {
    const fail = () => ({
      ok: false as const,
      error: { kind: 'timeout', message: 'timeout', retryable: true },
    })
    /** Następne żądanie strony czeka, aż test je zwolni - w trakcie może przyjść realtime. */
    const holdNextPage = () => {
      let release!: (v: unknown) => void
      const held = new Promise((resolve) => (release = resolve))
      mocks.messagesList.mockImplementationOnce((() => held) as never)
      return { release }
    }

    it('wiadomość odebrana w trakcie pobierania zostaje', async () => {
      // Mutacja: bez `keepCurrent` pobrana strona zastępuje listę i wiadomość live znika.
      const s = await spySubscribe()
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const held = holdNextPage()
      const loading = store.loadMessages('r-g1')
      await settle()
      await liveCreate(9)
      held.release(page(range(1, 3)))
      await loading

      expect(ids(store)).toEqual(['s1', 's2', 's3', 's9'])
      s.mockRestore()
    })

    it('własna wiadomość potwierdzona w trakcie pobierania zostaje', async () => {
      // Mutacja: bez `noteRealtimeChange` po udanym POST strona gubi potwierdzoną wiadomość.
      const store = useAdminChatStore()
      await store.loadRooms()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      mocks.sendText.mockResolvedValueOnce({ ok: true, data: row('s9', T(9), 'moja') })
      const held = holdNextPage()
      const loading = store.loadMessages('r-g1')
      await settle()
      await store.sendText('r-g1', 'moja')
      held.release(page(range(1, 3)))
      await loading

      expect(ids(store)).toContain('s9')
    })

    it('wiersz usunięty na serwerze znika przy przeładowaniu', async () => {
      // Mutacja: `keepCurrent` zawsze prawdziwe (zastąpienie bez filtra) zostawia usunięty wiersz.
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      mocks.messagesList.mockImplementation(serverOf(range(1, 2)))
      await store.loadMessages('r-g1')

      expect(ids(store)).toEqual(['s1', 's2'])
    })

    it('dwa wczytania: starsza odpowiedź nie nadpisze nowszej', async () => {
      // Mutacja: bez numeru żądania i `applied` starsza odpowiedź cofa listę do [s1].
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      const first = holdNextPage()
      const a = store.loadMessages('r-g1')
      await settle()
      const second = holdNextPage()
      const b = store.loadMessages('r-g1')
      await settle()
      second.release(page(range(1, 2)))
      await b
      first.release(page(range(1, 1)))
      await a

      expect(ids(store)).toEqual(['s1', 's2'])
      expect(store.loadingMessages['r-g1']).toBe(false)
    })

    it('starsze wczytanie kończy się pierwsze, nowsze nie udaje się: strona starszego zostaje', async () => {
      // Mutacja: porównanie z `requested` zamiast `applied` odrzuca dobrą starszą stronę.
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      const first = holdNextPage()
      const a = store.loadMessages('r-g1')
      await settle()
      const second = holdNextPage()
      const b = store.loadMessages('r-g1')
      await settle()
      first.release(page(range(1, 1)))
      await a
      second.release(fail())
      await b

      expect(ids(store)).toEqual(['s1'])
    })

    it('zatrzymanie realtime w trakcie pobierania: odpowiedź nie trafia do stanu', async () => {
      // Mutacja: bez sprawdzenia `epoch` po odpowiedzi stara strona wraca po wylogowaniu.
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      const held = holdNextPage()
      const loading = store.loadMessages('r-g1')
      await settle()
      store.stopRealtime()
      held.release(page(range(1, 2)))
      await loading

      expect(ids(store)).toEqual(['s1', 's2', 's3'])
    })

    it('wskaźnik wczytywania trzyma się do końca ostatniego otwartego żądania', async () => {
      // Mutacja: zdejmowanie wskaźnika w każdym żądaniu (bez licznika `open`) kończy je za wcześnie.
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      const first = holdNextPage()
      const a = store.loadMessages('r-g1')
      await settle()
      const second = holdNextPage()
      const b = store.loadMessages('r-g1')
      await settle()
      second.release(fail())
      await b
      expect(store.loadingMessages['r-g1']).toBe(true)
      first.release(page(range(1, 1)))
      await a

      expect([ids(store), store.loadingMessages['r-g1']]).toEqual([['s1'], false])
    })

    it('wiersz live bez odczytanej treści ustępuje czytelnej wersji ze strony', async () => {
      // Mutacja: bez reguły „nieodszyfrowany live ustępuje stronie” wiersz zostaje z pustą treścią.
      const s = await spySubscribe()
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const held = holdNextPage()
      const loading = store.loadMessages('r-g1')
      await settle()
      await handlers.chat_messages?.({
        action: 'create',
        record: {
          id: 's9',
          room: 'r-g1',
          author: 'u2',
          author_name: 'Anna N.',
          body: '',
          ciphertext: 'nokey',
          iv: 'iv',
          key_version: 2,
          type: 'text',
          pilgrimage: 'pg1',
          group: 'g1',
          dm_participants: [],
          created: T(9).replace('T', ' '),
        },
      })
      held.release(page([...range(1, 3), row('s9', T(9), 'tajne')]))
      await loading

      expect(store.messagesByRoom['r-g1']?.find((m) => m.id === 's9')?.body).toBe('tajne')
      s.mockRestore()
    })

    it('dociąg zastosowany, spóźniona odpowiedź starszego wczytania nie cofa dociągniętych wierszy', async () => {
      // Mutacja: dociąg bez numeru z sekwencji wczytań nie unieważnia spóźnionej starszej strony.
      const s = await spySubscribe()
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const held = holdNextPage()
      const loading = store.loadMessages('r-g1')
      await settle()
      mocks.messagesList.mockImplementation(serverOf(range(1, 5)))
      reconnect()
      await settle()
      await settle()
      await settle()
      const mid = ids(store)
      held.release(page(range(1, 1)))
      await loading

      expect([mid, ids(store)]).toEqual([
        ['s1', 's2', 's3', 's4', 's5'],
        ['s1', 's2', 's3', 's4', 's5'],
      ])
      s.mockRestore()
    })

    it('nowsze wczytanie wyprzedza dociąg: lista z wczytania zostaje, piny i reakcje się odświeżają', async () => {
      // Mutacja: bez `superseded` dociąg nadpisuje listę zastosowaną przez nowsze wczytanie.
      const s = await spySubscribe()
      const store = useAdminChatStore()
      mocks.messagesList.mockImplementation(serverOf(range(1, 3)))
      await store.loadMessages('r-g1')
      store.ensureRealtime()
      const held = holdNextPage()
      reconnect()
      await settle()
      await settle()
      mocks.pinsList.mockClear()
      mocks.reactionsList.mockClear()
      mocks.messagesList.mockImplementation(serverOf(range(20, 22)))
      await store.loadMessages('r-g1')
      held.release(page(range(10, 12)))
      await settle()
      await settle()

      expect(ids(store)).toEqual(['s20', 's21', 's22'])
      expect(mocks.pinsList).toHaveBeenCalledWith('r-g1')
      expect(mocks.reactionsList).toHaveBeenCalledWith('s12')
      s.mockRestore()
    })

    const fileRow = (id: string, n: number) => ({
      ...row(id, T(n), ''),
      type: 'file',
      ciphertext: 'file:' + id,
      iv: 'iv',
      keyVersion: 1,
    })
    const bodies = (s: ReturnType<typeof useAdminChatStore>) =>
      (s.messagesByRoom['r-g1'] ?? []).map(
        (m) => m.id + ':' + (m.deletedAt ? 'DEL' : m.encryptedFiles?.length ? 'FILE' : m.body),
      )
    const r = (n: number) => row(`s${n}`, T(n))
    const open = async (rows: ReturnType<typeof row>[], rt = true) => {
      await spySubscribe()
      const store = useAdminChatStore()
      await store.loadRooms()
      mocks.messagesList.mockResolvedValueOnce(page(rows) as never)
      await store.loadMessages('r-g1')
      if (rt) store.ensureRealtime()
      return store
    }
    const s3 = async () => {
      await settle()
      await settle()
      await settle()
    }
    const live = (action: string, n: number, x: object = {}) =>
      handlers.chat_messages?.({
        action,
        record: {
          id: `s${n}`,
          room: 'r-g1',
          author: 'u2',
          author_name: 'A',
          body: 'live',
          type: 'text',
          pilgrimage: 'pg1',
          group: 'g1',
          dm_participants: [],
          created: T(n),
          ...x,
        },
      })
    const defer = () => {
      let go!: (v?: unknown) => void
      const p = new Promise((q) => (go = q))
      return { p, go }
    }

    it('usunięcie z realtime w trakcie pobierania nie wraca ze stroną', async () => {
      const store = await open([r(1), r(2)])
      const h = holdNextPage()
      const l = store.loadMessages('r-g1')
      await settle()
      await handlers.chat_messages?.({ action: 'delete', record: { id: 's2', room: 'r-g1' } })
      h.release(page([r(1), r(2)]))
      await l
      expect(ids(store)).toEqual(['s1'])
    })

    it('zmiana wiersza starszego niż strona nie robi dziury w historii', async () => {
      const store = await open([r(100)])
      const h = holdNextPage()
      const l = store.loadMessages('r-g1')
      await settle()
      await live('update', 5)
      h.release(page([r(99), r(100)], 4))
      await l
      expect(ids(store)).toEqual(['s99', 's100'])
    })

    it('własne usunięcie w trakcie dociągu, który zastępuje listę, zostaje nagrobkiem', async () => {
      const store = await open([r(1), r(40), r(41)])
      const h = Array.from({ length: 5 }, () => holdNextPage())
      reconnect()
      await s3()
      await store.deleteMessage('s40')
      for (const [i, x] of h.entries()) {
        x.release(page([r(39 - i), r(40), r(42)], 9))
        await s3()
      }
      expect(bodies(store).find((b: string) => b.startsWith('s40'))).toBe('s40:DEL')
    })

    it('wysłany plik zostaje, gdy w tym czasie wraca strona', async () => {
      const store = await open([r(1)])
      const h = holdNextPage()
      const l = store.loadMessages('r-g1')
      await settle()
      mocks.sendWithFiles.mockResolvedValueOnce({ ok: true, data: fileRow('s9', 9) } as never)
      await store.sendFiles('r-g1', [new File(['a'], 'a.pdf')], 'file')
      h.release(page([r(1)]))
      await l
      expect(ids(store)).toEqual(['s1', 's9'])
    })

    it('utworzona ankieta zostaje, gdy w tym czasie wraca strona', async () => {
      const store = await open([r(1)])
      const h = holdNextPage()
      const l = store.loadMessages('r-g1')
      await settle()
      mocks.pollsCreate.mockResolvedValueOnce({ ok: true, data: { id: 'p1' } })
      mocks.sendPollMessage.mockResolvedValueOnce({ ok: true, data: { ...r(9), type: 'poll', poll: 'p1' } })
      await store.createPoll('r-g1', 'q', ['a', 'b'])
      h.release(page([r(1)]))
      await l
      expect(ids(store)).toEqual(['s1', 's9'])
    })

    it('numer żądania powstaje przy wysłaniu, nie przed czekaniem na klucz', async () => {
      const store = await open([r(1)])
      const k = defer()
      mocks.prepareRoom.mockImplementationOnce((async () => {
        await k.p
        return { state: 'ready', version: 1 }
      }) as never)
      const l = store.loadMessages('r-g1')
      await settle()
      mocks.messagesList.mockResolvedValueOnce(page([r(1), r(2)]) as never)
      reconnect()
      await s3()
      mocks.messagesList.mockResolvedValueOnce(page([r(1), r(2), r(3)]) as never)
      k.go()
      await l
      expect(ids(store)).toEqual(['s1', 's2', 's3'])
    })

    it('nieudane wczytanie nie zabiera dociągowi zmian z realtime', async () => {
      const store = await open([r(1), r(2), r(3)])
      const cu = holdNextPage()
      reconnect()
      await s3()
      mocks.messagesList.mockResolvedValueOnce(fail() as never)
      await store.loadMessages('r-g1')
      await live('update', 2)
      cu.release(page([r(1), r(2), r(3)]))
      await s3()
      expect(bodies(store)).toEqual(['s1:s1', 's2:live', 's3:s3'])
    })

    it('strona poprzedniej pielgrzymki jest odrzucana, a kolejne wczytanie działa', async () => {
      const store = await open([r(1)])
      const h = holdNextPage()
      const l = store.loadMessages('r-g1')
      await settle()
      mocks.activeId = 'pg2'
      await store.loadRooms()
      h.release(page([r(1), r(2)]))
      await l
      const mid = [ids(store), store.loadingMessages['r-g1']]
      mocks.activeId = 'pg1'
      await store.loadRooms()
      mocks.messagesList.mockResolvedValueOnce(page([r(1), r(2)]) as never)
      await store.loadMessages('r-g1')
      expect([mid, ids(store)]).toEqual([
        [[], false],
        ['s1', 's2'],
      ])
    })

    it('zmiana wiersza z listy wygrywa ze starszą stroną', async () => {
      const store = await open([r(1), r(2)])
      const h = holdNextPage()
      const l = store.loadMessages('r-g1')
      await settle()
      await live('update', 2)
      h.release(page([r(1), r(2)]))
      await l
      expect(bodies(store)).toEqual(['s1:s1', 's2:live'])
    })
  })
})

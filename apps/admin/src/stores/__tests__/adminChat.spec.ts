import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminChatStore } from '../chat'

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  pollsCreate: vi.fn(),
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
      rooms: { listByPilgrimage: mocks.roomsList },
      messages: {
        remove: mocks.messagesRemove,
        list: vi.fn(async (roomId: string) => ({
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
        sendText: mocks.sendText,
        sendWithFiles: mocks.sendWithFiles,
        sendPollMessage: mocks.sendPollMessage,
      },
      attendance: { create: mocks.attendanceCreate },
      reactions: { listByMessage: vi.fn(async () => ({ ok: true, data: [] })), toggle: vi.fn() },
      polls: {
        get: vi.fn(async () => ({ ok: false, error: { message: 'brak' } })),
        votes: vi.fn(async () => ({ ok: false, error: { message: 'brak' } })),
        create: mocks.pollsCreate,
        vote: vi.fn(),
        unvote: vi.fn(),
      },
      mentionGroups: { listByRoom: mocks.mgList, create: mocks.mgCreate, remove: mocks.mgRemove },
      pins: { listByRoom: vi.fn(async () => ({ ok: true, data: [] })), create: vi.fn(), remove: vi.fn() },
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
      return { id: mocks.activeId, name: mocks.activeId === 'pg1' ? 'Pielgrzymka 1' : 'Pielgrzymka 2' }
    },
  }),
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

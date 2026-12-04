import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminChatStore } from '../chat'

const mocks = vi.hoisted(() => ({
  activeId: 'pg1',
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
  /** Silnik E2E z atrapą kryptografii (ADR-0060): bez sieci i IndexedDB. */
  class FakeE2ee {
    init = async () => 'ready' as const
    prepareRoom = async () => ({ state: 'ready' as const, version: 1 })
    encrypt = async (_room: string, text: string) => ({ ciphertext: `enc:${text}`, iv: 'iv', keyVersion: 1 })
    decrypt = async (_room: string, m: { ciphertext?: string; body?: string }) =>
      m.ciphertext ? m.ciphertext.replace(/^enc:/, '') : (m.body ?? '')
  }
  return {
    ...actual,
    ChatE2ee: FakeE2ee,
    createChatKeyTransport: () => ({}),
    createIndexedDbKeyStore: () => ({}),
    createChatRepositories: () => ({
      rooms: { listByPilgrimage: mocks.roomsList },
      messages: {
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
        sendText: vi.fn(),
        sendWithFiles: vi.fn(),
        sendPollMessage: vi.fn(),
      },
      reactions: { listByMessage: vi.fn(async () => ({ ok: true, data: [] })), toggle: vi.fn() },
      polls: { get: vi.fn(), votes: vi.fn(), create: vi.fn(), vote: vi.fn(), unvote: vi.fn() },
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
    logout: vi.fn(),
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
})

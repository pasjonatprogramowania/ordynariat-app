import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import {
  ChatDirectoryRepository,
  ChatMessagesRepository,
  ChatPinsRepository,
  ChatPollsRepository,
  ChatReactionsRepository,
  ChatRoomPrefsRepository,
  ChatRoomsRepository,
  createChatRepositories,
} from './repositories/chatRepo.js'

const BASE = 'http://pb.test'
const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const installFetch = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: { url: string; init?: RequestInit }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return handler(String(url), init)
    }),
  )
  return { calls }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('ChatRoomsRepository', () => {
  it('listuje pokoje pielgrzymki', async () => {
    installFetch(() =>
      jsonResponse({
        page: 1,
        perPage: 50,
        totalItems: 1,
        totalPages: 1,
        items: [
          {
            id: 'r1',
            pilgrimage: 'p1',
            group: '',
            room_type: 'pilgrimage',
            name: 'Pokój',
            last_message_at: '',
            created: '',
            updated: '',
          },
        ],
      }),
    )
    const repo = new ChatRoomsRepository(client())
    const res = await repo.listByPilgrimage('p1')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data[0]?.id).toBe('r1')
  })
})

describe('ChatMessagesRepository', () => {
  it('wysyła tekst z cytowaniem i wzmiankami', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({
        id: 'm1',
        room: 'r1',
        author: 'u1',
        author_name: 'Jan',
        body: '@all hi',
        type: 'text',
        attachments: [],
        link_urls: [],
        poll: '',
        pilgrimage: 'p1',
        group: '',
        reply_to: 'm0',
        reply_preview: 'poprzednia',
        reply_author_name: 'Anna N.',
        mentions: ['all'],
        created: '2026-01-01',
        updated: '2026-01-01',
      }),
    )
    const repo = new ChatMessagesRepository(client())
    const res = await repo.sendText({
      room: 'r1',
      body: '@all hi',
      pilgrimage: 'p1',
      replyTo: 'm0',
      mentions: ['all'],
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.data.replyTo).toBe('m0')
      expect(res.data.mentions).toEqual(['all'])
    }
    expect(calls[0]?.url).toContain('/api/collections/chat_messages/records')
    expect(String(calls[0]?.init?.body ?? '')).toContain('"reply_to":"m0"')
  })

  it('powtórzony klucz: serwer oddaje samo id, a repozytorium dociąga cały wiersz (#763)', async () => {
    const row = {
      id: 'm9',
      room: 'r1',
      author: 'u1',
      author_name: 'Jan',
      body: 'hi',
      type: 'text',
      pilgrimage: 'p1',
      created: '2026-08-15T10:00:00.000Z',
    }
    const { calls } = installFetch((_url, init) => jsonResponse(init?.method === 'POST' ? { id: 'm9' } : row))
    const repo = new ChatMessagesRepository(client())
    const res = await repo.sendText({ room: 'r1', body: 'hi', pilgrimage: 'p1', idempotencyKey: 'k1' })
    expect(res).toMatchObject({ ok: true, data: { id: 'm9', body: 'hi' } })
    expect(calls).toHaveLength(2)
  })

  // #763: powtórzony klucz ankiety - serwer oddaje samo id wiadomości, więc dociągamy cały wiersz.
  it('powtórzony klucz wiadomości ankiety dociąga wiersz po id', async () => {
    const row = {
      id: 'm9',
      room: 'r1',
      author: 'u1',
      author_name: 'Jan',
      body: 'Ankieta',
      type: 'poll',
      poll: 'p1',
      pilgrimage: 'p1',
      created: '2026-08-15T10:00:00.000Z',
    }
    const { calls } = installFetch((_url, init) => jsonResponse(init?.method === 'POST' ? { id: 'm9' } : row))
    const repo = new ChatMessagesRepository(client())
    const res = await repo.sendPollMessage({
      room: 'r1',
      body: 'Ankieta',
      pollId: 'p1',
      pilgrimage: 'p1',
      idempotencyKey: 'k1',
    })
    expect(res).toMatchObject({ ok: true, data: { id: 'm9', body: 'Ankieta' } })
    expect(calls).toHaveLength(2)
  })

  it('listuje wiadomości pokoju', async () => {
    installFetch(() =>
      jsonResponse({
        page: 1,
        perPage: 30,
        totalItems: 1,
        totalPages: 1,
        items: [
          {
            id: 'm1',
            room: 'r1',
            author: 'u1',
            author_name: 'Jan',
            body: 'hi',
            type: 'text',
            attachments: [],
            link_urls: [],
            poll: '',
            pilgrimage: 'p1',
            group: '',
            created: '',
            updated: '',
          },
        ],
      }),
    )
    const repo = new ChatMessagesRepository(client())
    const res = await repo.list('r1')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data.items).toHaveLength(1)
  })

  // #715: PocketBase porównuje `created` jako tekst ze spacją - ISO z `T` łapie cały dzień.
  it('normalizuje before do tekstowej postaci created (spacja zamiast T)', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ page: 1, perPage: 30, totalItems: 0, totalPages: 0, items: [] }),
    )
    const repo = new ChatMessagesRepository(client())
    await repo.list('r1', { before: '2026-08-15T10:00:00.000Z' })
    const url = decodeURIComponent(String(calls[0]?.url ?? '')).replaceAll('+', ' ')
    expect(url).toContain('created < "2026-08-15 10:00:00.000Z"')
    expect(url).not.toContain('2026-08-15T10:00:00.000Z')
  })

  // ADR-0063: usunięcie to nagrobek przez endpoint, nie twarde DELETE.
  it('usuwa wiadomość przez endpoint nagrobka', async () => {
    const { calls } = installFetch(() =>
      jsonResponse({ id: 'm1', deleted_at: '2026-08-15 10:05:00.000Z', deleted_by: 'u1' }),
    )
    const repo = new ChatMessagesRepository(client())
    const res = await repo.remove('m1')
    expect(res.ok).toBe(true)
    expect(calls[0]?.url).toBe(`${BASE}/api/ordynariat/chat/messages/m1/delete`)
    expect(calls[0]?.init?.method).toBe('POST')
  })

  it('mapuje pola nagrobka z listy', async () => {
    installFetch(() =>
      jsonResponse({
        page: 1,
        perPage: 30,
        totalItems: 1,
        totalPages: 1,
        items: [
          {
            id: 'm1',
            room: 'r1',
            author: 'u1',
            author_name: 'Jan',
            body: '',
            type: 'text',
            attachments: [],
            link_urls: [],
            poll: '',
            pilgrimage: 'p1',
            group: '',
            created: '',
            updated: '',
            deleted_at: '2026-08-15 10:05:00.000Z',
            deleted_by: 'u2',
          },
        ],
      }),
    )
    const res = await new ChatMessagesRepository(client()).list('r1')
    expect(res.ok && res.data.items[0]).toMatchObject({
      deletedAt: '2026-08-15 10:05:00.000Z',
      deletedBy: 'u2',
    })
  })

  it('wysyła mieszane załączniki przez FormData z wydłużonym limitem czasu', async () => {
    let seenSignal: AbortSignal | undefined
    const { calls } = installFetch((_u, init) => {
      seenSignal = init?.signal ?? undefined
      return jsonResponse({
        id: 'm-files',
        room: 'r1',
        author: 'u1',
        author_name: 'Jan',
        body: 'Załączniki',
        type: 'file',
        attachments: ['a_abc1234567.pdf', 'b_abc1234567.gpx'],
        link_urls: [],
        poll: '',
        pilgrimage: 'p1',
        group: '',
        created: '2026-01-01',
        updated: '2026-01-01',
      })
    })
    const repo = new ChatMessagesRepository(client())
    const res = await repo.sendWithFiles({
      room: 'r1',
      body: 'Załączniki',
      type: 'file',
      pilgrimage: 'p1',
      files: [
        new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }),
        new File(['<gpx/>'], 'b.gpx', { type: 'application/gpx+xml' }),
      ],
    })
    expect(res.ok).toBe(true)
    expect(seenSignal).toBeDefined()
    expect(calls[0]?.init?.body instanceof FormData).toBe(true)
  })
})

describe('ChatReactionsRepository', () => {
  it('dodaje reakcję gdy brak istniejącej', async () => {
    let step = 0
    installFetch(() => {
      step++
      if (step === 1) return jsonResponse({ page: 1, perPage: 1, totalItems: 0, totalPages: 0, items: [] })
      return jsonResponse({ id: 'r1', message: 'm1', user: 'u1', emoji: '👍' })
    })
    const repo = new ChatReactionsRepository(client())
    const res = await repo.toggle('m1', '👍', 'u1')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data.added).toBe(true)
  })
})

describe('ChatPollsRepository', () => {
  it('tworzy ankietę', async () => {
    installFetch(() =>
      jsonResponse({
        id: 'p1',
        room: 'r1',
        author: 'u1',
        question: 'Q?',
        options: [{ id: 'o1', label: 'A' }],
        multi: false,
        closes_at: '',
        created: '',
        updated: '',
      }),
    )
    const repo = new ChatPollsRepository(client())
    const res = await repo.create({
      room: 'r1',
      question: 'Q?',
      options: [
        { id: 'o1', label: 'A' },
        { id: 'o2', label: 'B' },
      ],
    })
    expect(res.ok).toBe(true)
  })

  // #763: powtórzony klucz idempotencji - serwer oddaje tylko id, więc dociągamy cały wiersz.
  it('powtórzony klucz tworzenia ankiety dociąga wiersz po id', async () => {
    const pollRow = {
      id: 'p9',
      room: 'r1',
      author: 'u1',
      question: 'Q?',
      options: [{ id: 'o1', label: 'A' }],
      multi: false,
      closes_at: '',
      created: '',
      updated: '',
    }
    const { calls } = installFetch((_url, init) =>
      jsonResponse(init?.method === 'POST' ? { id: 'p9' } : pollRow),
    )
    const repo = new ChatPollsRepository(client())
    const res = await repo.create({
      room: 'r1',
      question: 'Q?',
      options: [{ id: 'o1', label: 'A' }],
      idempotencyKey: 'k1',
    })
    expect(res).toMatchObject({ ok: true, data: { id: 'p9', question: 'Q?' } })
    expect(calls).toHaveLength(2)
  })

  it('pobiera głosy', async () => {
    installFetch(() =>
      jsonResponse({
        page: 1,
        perPage: 500,
        totalItems: 1,
        totalPages: 1,
        items: [{ id: 'v1', poll: 'p1', user: 'u1', option_id: 'o1', created: '' }],
      }),
    )
    const repo = new ChatPollsRepository(client())
    const res = await repo.votes('p1')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data[0]?.optionId).toBe('o1')
  })
})

describe('ChatPinsRepository, ChatRoomPrefsRepository i ChatDirectoryRepository', () => {
  it('listuje i tworzy przypięcia pokoju', async () => {
    const { calls } = installFetch((_u, init) => {
      if (init?.method === 'POST') {
        return jsonResponse({
          id: 'pin1',
          room: 'r1',
          pilgrimage: 'p1',
          kind: 'announcement',
          title: 'Zbiórka',
          body: 'O 7:00',
          author: 'u1',
          author_name: 'Jan K.',
        })
      }
      return jsonResponse({
        page: 1,
        perPage: 50,
        totalItems: 1,
        totalPages: 1,
        items: [
          {
            id: 'pin1',
            room: 'r1',
            pilgrimage: 'p1',
            kind: 'announcement',
            title: 'Zbiórka',
            body: 'O 7:00',
            author: 'u1',
            author_name: 'Jan K.',
          },
        ],
      })
    })
    const repo = new ChatPinsRepository(client())
    const created = await repo.create({
      room: 'r1',
      kind: 'announcement',
      title: 'Zbiórka',
      body: 'O 7:00',
    })
    expect(created.ok).toBe(true)
    const listed = await repo.listByRoom('r1')
    expect(listed.ok).toBe(true)
    if (listed.ok) expect(listed.data).toHaveLength(1)
    expect(calls[0]?.url).toContain('/api/collections/chat_pins/records')
  })

  it('przełącza wyciszenie pokoju (chat_room_prefs)', async () => {
    let step = 0
    installFetch((_u, init) => {
      step++
      if (step === 1) return jsonResponse({ page: 1, perPage: 1, totalItems: 0, totalPages: 0, items: [] })
      if (init?.method === 'POST') {
        return jsonResponse({ id: 'pref1', room: 'r1', user: 'u1', muted: true })
      }
      return jsonResponse({ id: 'pref1', room: 'r1', user: 'u1', muted: false })
    })
    const repo = new ChatRoomPrefsRepository(client())
    const res = await repo.setMuted('r1', 'u1', true)
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data.muted).toBe(true)
  })

  it('aktualizuje przypięcie (update) i zapisuje folder oraz kolor pokoju (upsertPrefs)', async () => {
    let prefStep = 0
    const { calls } = installFetch((url, init) => {
      if (url.includes('/api/collections/chat_pins/records/pin1') && init?.method === 'PATCH') {
        return jsonResponse({
          id: 'pin1',
          room: 'r1',
          pilgrimage: 'p1',
          kind: 'announcement',
          title: 'Nowy tytuł',
          body: 'Nowa treść',
          author: 'u1',
          author_name: 'Jan K.',
        })
      }
      if (url.includes('/api/collections/chat_room_prefs/records')) {
        prefStep++
        if (prefStep === 1)
          return jsonResponse({ page: 1, perPage: 1, totalItems: 0, totalPages: 0, items: [] })
        return jsonResponse({
          id: 'pref1',
          room: 'r1',
          user: 'u1',
          muted: false,
          folder: 'Grupa Y',
          color: 'amber',
        })
      }
      return jsonResponse({})
    })

    const pins = new ChatPinsRepository(client())
    const updated = await pins.update('pin1', {
      kind: 'announcement',
      title: 'Nowy tytuł',
      body: 'Nowa treść',
    })
    expect(updated.ok).toBe(true)
    if (updated.ok) expect(updated.data.title).toBe('Nowy tytuł')

    const prefs = new ChatRoomPrefsRepository(client())
    const saved = await prefs.upsertPrefs('r1', 'u1', { folder: 'Grupa Y', color: 'amber' })
    expect(saved.ok).toBe(true)
    if (saved.ok) {
      expect(saved.data.folder).toBe('Grupa Y')
      expect(saved.data.color).toBe('amber')
    }
    expect(calls[0]?.init?.method).toBe('PATCH')
  })

  it('pobiera katalog RODO, otwiera DM i udostępnia historię', async () => {
    const { calls } = installFetch((url) => {
      if (url.includes('/api/ordynariat/chat/directory')) {
        return jsonResponse({
          items: [{ userId: 'u2', displayName: 'Anna N.', roleLabel: 'Uczestnik', isStaff: false }],
          pilgrimagePhone: '+48221002030',
          groupPhones: {},
        })
      }
      if (url.includes('/api/ordynariat/chat/direct')) {
        return jsonResponse({
          id: 'dm1',
          pilgrimage: 'p1',
          group: '',
          room_type: 'direct',
          dm_participants: ['u1', 'u2'],
          dm_labels: { u1: 'Jan K.', u2: 'Anna N.' },
          name: 'Jan K. / Anna N.',
        })
      }
      return jsonResponse({ ok: true, messageId: 'sys1', count: 5 })
    })
    const repo = new ChatDirectoryRepository(client())
    const dir = await repo.list('p1')
    expect(dir.ok).toBe(true)
    if (dir.ok) expect(dir.data.items[0]?.displayName).toBe('Anna N.')

    const dm = await repo.openDirect('p1', 'u2')
    expect(dm.ok).toBe(true)
    if (dm.ok) expect(dm.data.roomType).toBe('direct')

    const shared = await repo.shareHistory('r1', { recipientName: 'Anna N.', limit: 5 })
    expect(shared.ok).toBe(true)
    if (shared.ok) expect(shared.data.count).toBe(5)
    expect(calls[2]?.url).toContain('/api/ordynariat/chat/rooms/r1/share-history')
  })
})

describe('createChatRepositories', () => {
  it('tworzy komplet repozytoriów', () => {
    const repos = createChatRepositories(client())
    expect(repos.rooms).toBeInstanceOf(ChatRoomsRepository)
    expect(repos.messages).toBeInstanceOf(ChatMessagesRepository)
    expect(repos.reactions).toBeInstanceOf(ChatReactionsRepository)
    expect(repos.polls).toBeInstanceOf(ChatPollsRepository)
    expect(repos.pins).toBeInstanceOf(ChatPinsRepository)
    expect(repos.prefs).toBeInstanceOf(ChatRoomPrefsRepository)
    expect(repos.directory).toBeInstanceOf(ChatDirectoryRepository)
  })
})

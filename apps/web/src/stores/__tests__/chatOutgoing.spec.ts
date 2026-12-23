import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

/**
 * #763 i #771: prawdziwy store i prawdziwa kolejka; atrapami są serwer (z odrzucaniem powtórzonego
 * klucza jak hook #756), szyfrowanie, kanał na żywo i pamięć telefonu.
 */
type Row = Record<string, unknown> & { id: string }
const fake = vi.hoisted(() => ({
  rows: [] as Row[],
  keys: new Map<string, string>(),
  /** Kolejne odpowiedzi POST: status błędu, 'lost' = zapisane, ale odpowiedź zginęła. */
  replies: [] as (number | 'lost')[],
  locked: false,
  /** Zalogowana osoba. */
  userId: 'u1' as string | null,
  /** Wersja klucza pokoju: inną serwer odrzuca (rotacja po zmianie składu grupy). */
  keyVersion: 1,
  /** Telefon dostał już bieżący klucz pokoju; stary klucz przepadł. */
  hasRoomKey: true,
  /** Dlaczego nie ma klucza: czeka na kogoś z pokoju, brak dostępu albo błąd bez stanu. */
  noKeyState: 'waiting' as string | undefined,
  lostOldKey: false,
  /** Wstrzymuje pobranie klucza pokoju. */
  keyGate: null as Promise<void> | null,
  /** Wstrzymuje pobranie pokoju spoza listy. */
  roomGate: null as Promise<void> | null,
  posts: 0,
  next: 0,
  disk: new Map<string, Row[]>(),
  /** Wstrzymuje odczyt pamięci telefonu. */
  diskGate: null as Promise<void> | null,
  pageFails: false,
  on: new Map<string, (event: { action: string; record: unknown }) => Promise<void> | void>(),
}))

vi.mock('@/router', () => ({ router: { currentRoute: { value: {} } } }))
vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pg1' }, activeId: 'pg1' }),
}))
vi.mock('@/features/chat/cache', () => ({
  loadRoomCache: async (room: string) => {
    const rows = fake.disk.get(room) ?? null
    await fake.diskGate
    return rows
  },
  saveRoomCache: async (room: string, messages: Row[]) => {
    fake.disk.set(
      room,
      messages.filter((m) => !m.id.startsWith('tmp_')).map((m) => ({ ...m, body: '' })),
    )
  },
  clearAllChatCache: async () => undefined,
}))
vi.mock('@ordynariat/ui/composables/useChatE2ee', async () => {
  const { ref } = await import('vue')
  return {
    useChatE2ee: () =>
      new Proxy(
        {
          error: ref(null),
          roomState: {
            get value() {
              return { r1: fake.hasRoomKey ? 'ready' : fake.noKeyState }
            },
          },
          ensureRoom: async () => {
            await fake.keyGate
            return fake.hasRoomKey
          },
          noteDecrypted: () => undefined,
          reset: () => undefined,
        },
        { get: (target, key) => Reflect.get(target, key) ?? ref(null) },
      ),
  }
})
vi.mock('@ordynariat/api-client', async (original) => {
  const actual = await original<typeof import('@ordynariat/api-client')>()
  const { ChatCryptoError } = await import('@ordynariat/shared')
  return {
    ...actual,
    ChatE2ee: class {
      async encrypt(_room: string, body: string) {
        if (fake.locked) throw new Error('brak klucza')
        return { ciphertext: `c:${body}:${(fake.next += 1)}`, iv: 'iv', keyVersion: fake.keyVersion }
      }
      async decryptContent(_room: string, m: { ciphertext: string; author: string }) {
        if (fake.lostOldKey) throw new ChatCryptoError('no_key', 'Brak klucza do tej wiadomości.')
        // Autor wchodzi do podpisu szyfrogramu: cudzej wiadomości nie da się tak odczytać.
        if (m.author !== 'u1') throw new ChatCryptoError('decrypt_failed', 'Inny autor.')
        return { text: m.ciphertext.split(':')[1]!, files: [] }
      }
      async decrypt(m: { ciphertext?: string }) {
        return String(m.ciphertext).split(':')[1]
      }
    },
    decryptMessages: async (_engine: unknown, _room: string, messages: Row[]) =>
      messages.map((m) => ({ ...m, body: String(m.ciphertext ?? '').split(':')[1] ?? '' })),
    RealtimeClient: class {
      subscribe(topic: string, handler: (event: { action: string; record: unknown }) => void) {
        fake.on.set(topic, handler)
      }
      stop() {}
    },
  }
})
vi.mock('@/stores/session', async () => {
  const { ApiError } =
    await vi.importActual<typeof import('@ordynariat/api-client')>('@ordynariat/api-client')
  const lost = () =>
    new ApiError('Serwer nie odpowiedział w czasie. Spróbuj ponownie.', 0, 'timeout', 0, '', '', true)
  const client = {
    list: async (collection: string) => {
      if (collection !== 'chat_messages')
        return { items: [], page: 1, perPage: 30, totalItems: 0, totalPages: 0 }
      if (fake.pageFails) throw lost()
      return {
        items: [...fake.rows].reverse(),
        page: 1,
        perPage: 30,
        totalItems: fake.rows.length,
        totalPages: 1,
      }
    },
    view: async (collection: string, id: string) => {
      if (collection === 'chat_messages') return fake.rows.find((r) => r.id === id)
      await fake.roomGate
      return { id, pilgrimage: 'pg1', group: 'g1', room_type: 'group', name: 'Grupa' }
    },
    create: async (_c: string, data: Row, opts: { headers: Record<string, string> }) => {
      fake.posts += 1
      const reply = fake.replies.shift()
      if (reply === 0) throw lost()
      if (typeof reply === 'number') throw new ApiError('Odmowa', reply)
      const key = opts.headers['X-Idempotency-Key']!
      // Hook idempotencji na powtórzony klucz oddaje samo id, a nie cały wiersz.
      const saved = fake.keys.get(key)
      if (saved) return { id: saved }
      if (data.key_version !== fake.keyVersion) throw new ApiError('Klucz pokoju jest nieaktualny.', 400)
      const row = {
        ...data,
        id: `m${(fake.next += 1)}`,
        author: 'u1',
        author_name: 'Jan',
        created: new Date().toISOString(),
      }
      fake.rows.push(row)
      fake.keys.set(key, row.id)
      if (reply === 'lost') throw lost()
      return row
    },
    fileUrl: () => '',
  }
  return {
    sessionClient: client,
    useSessionStore: () => ({
      get userId() {
        return fake.userId
      },
      user: { name: 'Jan' },
      isAuthenticated: true,
      logout: () => undefined,
    }),
  }
})

import { writeQueue } from '@/app/queue'
import { useChatStore } from '@/stores/chat'

const network = (online: boolean): void => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
}
const states = (): string[] => (useChatStore().messagesByRoom['r1'] ?? []).map((m) => `${m.body}:${m._state}`)
const lastId = (): string => useChatStore().messagesByRoom['r1']!.at(-1)!.id
const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 5))
const serverRow = (id: string, minute: number): Row => ({
  id,
  room: 'r1',
  author: 'u2',
  author_name: 'Anna N.',
  type: 'text',
  body: '',
  ciphertext: `c:${id}:0`,
  iv: 'iv',
  key_version: 1,
  keyVersion: 1,
  pilgrimage: 'pg1',
  group: 'g1',
  created: `2026-08-15T10:0${minute}:00.000Z`,
})
const live = async (action: string, record: Row): Promise<void> => {
  await fake.on.get('chat_messages')!({ action, record })
  await idle()
}
const onDisk = (): string[] => (fake.disk.get('r1') ?? []).map((m) => m.id)

beforeEach(async () => {
  setActivePinia(createPinia())
  Object.assign(fake, {
    rows: [],
    replies: [],
    posts: 0,
    locked: false,
    userId: 'u1',
    keyVersion: 1,
    hasRoomKey: true,
    noKeyState: 'waiting',
    lostOldKey: false,
    keyGate: null,
    roomGate: null,
    diskGate: null,
    pageFails: false,
  })
  fake.keys.clear()
  fake.disk.clear()
  fake.on.clear()
  network(true)
  await writeQueue.clear()
})

describe('wysłanie wiadomości przy słabym zasięgu (#763)', () => {
  it('odpowiedź zginęła: bez błędu, a w pokoju jest jedna wiadomość', async () => {
    fake.replies = ['lost']
    const res = await useChatStore().sendText('r1', 'Jestem')
    expect(res?.ok).toBe(true)
    await idle()
    expect(fake.rows).toHaveLength(1)
    expect(await writeQueue.list()).toEqual([])
    // Doręczona bez zdarzenia na żywo: przestaje „czekać" i ma id z serwera, więc strona jej nie powtórzy.
    expect(states()).toEqual(['Jestem:sent'])
    expect(lastId()).toBe(fake.rows[0]!.id)
    await useChatStore().loadMessages('r1')
    expect(useChatStore().messagesByRoom['r1']).toHaveLength(1)
  })

  it('zdarzenie na żywo przed potwierdzeniem z kolejki: dalej jedna wiadomość', async () => {
    network(false)
    const store = useChatStore()
    store.ensureRealtime()
    await store.sendText('r1', 'Jestem')
    // Inny szyfrogram niż w kopii lokalnej: zostaje ją rozpoznać po id.
    const { idempotencyKey } = (await writeQueue.list())[0]!
    const row = { ...serverRow('m-1', 1), author: 'u1', ciphertext: 'c:Jestem:stary' }
    fake.rows.push(row)
    fake.keys.set(idempotencyKey, row.id)
    await live('create', row)
    network(true)
    await writeQueue.flush('u1')
    await idle()
    expect(states()).toEqual(['Jestem:sent'])
  })

  it('dalej bez zasięgu: czeka w kolejce, a kolejka sama planuje ponowienie', async () => {
    fake.replies = [0, 0]
    expect((await useChatStore().sendText('r1', 'Jestem'))?.ok).toBe(true)
    await idle()
    expect(states()).toEqual(['Jestem:queued'])
    expect((await writeQueue.list())[0]?.nextAttemptAt).toBeTruthy()
  })

  it('serwer odrzucił wiadomość z kolejki: „Nie wysłano", a „Ponów" wysyła ją raz', async () => {
    network(false)
    await useChatStore().sendText('r1', 'Jestem')
    expect(states()).toEqual(['Jestem:queued'])
    network(true)
    fake.replies = [400]
    await writeQueue.flush('u1')
    await idle()
    expect(states()).toEqual(['Jestem:failed'])

    const id = lastId()
    const store = useChatStore()
    fake.posts = 0
    await Promise.all([store.retryText(id), store.retryText(id)])
    await idle()
    expect(fake.posts).toBe(1)
    expect(states()).toEqual(['Jestem:sent'])
    expect(fake.rows).toHaveLength(1)
    expect(await writeQueue.list()).toEqual([])
  })

  it('„Ponów" po zapisie, którego odpowiedź zginęła, nie tworzy drugiej wiadomości', async () => {
    const store = useChatStore()
    fake.replies = ['lost', 400]
    await store.sendText('r1', 'Jestem')
    await idle()
    expect(states()).toEqual(['Jestem:failed'])
    await store.retryText(lastId())
    expect(states()).toEqual(['Jestem:sent'])
    expect(fake.rows).toHaveLength(1)
  })

  it('serwer jeszcze zapisuje pierwszą próbę (409): wiadomość wraca do kolejki i dochodzi', async () => {
    const store = useChatStore()
    fake.replies = [400, 409]
    await store.sendText('r1', 'Jestem')
    expect(states()).toEqual(['Jestem:failed'])
    await store.retryText(lastId())
    await idle()
    expect(states()).toEqual(['Jestem:sent'])
    expect(fake.rows).toHaveLength(1)
  })

  it('zmiana klucza pokoju: „Ponów" szyfruje nowym kluczem', async () => {
    const store = useChatStore()
    network(false)
    await store.sendText('r1', 'Jestem')
    fake.keyVersion = 2
    // Kolejka nie odczyta starego szyfrogramu (#800), ale pokój ma jeszcze tekst w pamięci.
    fake.lostOldKey = true
    network(true)
    await writeQueue.flush('u1')
    await idle()
    expect(states()).toEqual(['Jestem:failed'])
    await store.retryText(lastId())
    expect(states()).toEqual(['Jestem:sent'])
    expect(fake.rows).toMatchObject([{ key_version: 2 }])
  })

  it('zmiana w kolejce w trakcie „Ponów" nie cofa stanu do „Nie wysłano"', async () => {
    const store = useChatStore()
    network(false)
    await store.sendText('r1', 'Jestem')
    network(true)
    fake.replies = [400]
    await writeQueue.flush('u1')
    await idle()
    let open = (): void => undefined
    fake.keyGate = new Promise<void>((resolve) => (open = resolve))
    const retry = store.retryText(lastId())
    network(false)
    await writeQueue.enqueue({ kind: 'chat.reaction.toggle', payload: {}, ownerId: 'u1' })
    await idle()
    expect(states()).toEqual(['Jestem:sending'])
    network(true)
    open()
    await retry
    expect(states()).toEqual(['Jestem:sent'])
  })

  it('brak klucza pokoju: tekst zostaje przy wiadomości i da się go ponowić', async () => {
    const store = useChatStore()
    fake.locked = true
    const res = await store.sendText('r1', 'Jestem')
    expect(res).toMatchObject({ ok: false, error: { message: expect.stringContaining('odblokowywany') } })
    expect(states()).toEqual(['Jestem:failed'])
    fake.locked = false
    await store.retryText(lastId())
    expect(states()).toEqual(['Jestem:sent'])
  })

  it('„Ponów" znowu odrzucone: wpis zostaje w kolejce na telefonie', async () => {
    const store = useChatStore()
    network(false)
    await store.sendText('r1', 'Jestem')
    network(true)
    fake.replies = [400, 400]
    await writeQueue.flush('u1')
    await idle()
    await store.retryText(lastId())
    expect(states()).toEqual(['Jestem:failed'])
    expect(await writeQueue.list()).toMatchObject([{ state: 'failed' }])
    await store.retryText(lastId())
    expect(states()).toEqual(['Jestem:sent'])
    expect(await writeQueue.list()).toEqual([])
  })

  it('klucz pokoju pobiera się długo: wiadomość od razu widać jako wysyłaną', async () => {
    const store = useChatStore()
    let open = (): void => undefined
    fake.keyGate = new Promise<void>((resolve) => (open = resolve))
    const sending = store.sendText('r1', 'Jestem')
    expect(states()).toEqual(['Jestem:sending'])
    open()
    await sending
    expect(states()).toEqual(['Jestem:sent'])
    expect(store.messagesByRoom['r1']![0]).toMatchObject({ pilgrimage: 'pg1', group: 'g1' })
  })

  describe('zmiana konta w trakcie (#768)', () => {
    const switchAccount = (store: ReturnType<typeof useChatStore>): void => {
      store.resetState()
      fake.userId = 'u2'
    }

    it('pierwsza wysyłka: następna osoba nie widzi tekstu i nic nie wychodzi z jej konta', async () => {
      const store = useChatStore()
      let open = (): void => undefined
      fake.keyGate = new Promise<void>((resolve) => (open = resolve))
      const sending = store.sendText('r1', 'Jestem')
      switchAccount(store)
      open()
      await sending
      await idle()
      expect(fake.posts).toBe(0)
      expect(store.messagesByRoom).toEqual({})
      expect(await writeQueue.list()).toEqual([])
    })

    it('pokój pobrany po zmianie konta nie trafia na listę następnej osoby', async () => {
      const store = useChatStore()
      let open = (): void => undefined
      fake.roomGate = new Promise<void>((resolve) => (open = resolve))
      const sending = store.sendText('r1', 'Jestem')
      await idle()
      switchAccount(store)
      open()
      await sending
      expect(store.rooms).toEqual([])
      expect(fake.posts).toBe(0)
    })

    it('„Ponów": nic nie wychodzi, a wpis czeka na swoją osobę', async () => {
      const store = useChatStore()
      network(false)
      await store.sendText('r1', 'Jestem')
      network(true)
      fake.replies = [400]
      await writeQueue.flush('u1')
      await idle()
      fake.posts = 0
      let open = (): void => undefined
      fake.keyGate = new Promise<void>((resolve) => (open = resolve))
      const retry = store.retryText(lastId())
      switchAccount(store)
      open()
      await retry
      expect(fake.posts).toBe(0)
      expect(await writeQueue.list()).toMatchObject([{ ownerId: 'u1', state: 'failed' }])
    })
  })

  it('pełna kolejka: „Nie wysłano" z powodem, bez obietnicy wysłania', async () => {
    network(false)
    const full = vi
      .spyOn(writeQueue, 'enqueue')
      .mockRejectedValueOnce(new Error('Kolejka zapisów jest pełna.'))
    const res = await useChatStore().sendText('r1', 'Jestem')
    full.mockRestore()
    expect(res).toMatchObject({ ok: false, error: { message: 'Kolejka zapisów jest pełna.' } })
    expect(states()).toEqual(['Jestem:failed'])
  })
})

describe('historia na telefonie i zdarzenia na żywo (#771)', () => {
  const history = [serverRow('a', 1), serverRow('b', 2)]

  it('wiadomość na żywo do nieotwartego pokoju dopisuje się do zapisanej historii', async () => {
    fake.disk.set('r1', history)
    useChatStore().ensureRealtime()
    await live('create', serverRow('c', 3))
    expect(onDisk()).toEqual(['a', 'b', 'c'])
    // Zapisana historia była już kiedyś na ekranie: nieprzeczytana jest tylko nowa wiadomość.
    useChatStore().rooms = [{ id: 'r1' } as never]
    expect(useChatStore().unreadCounts).toEqual({ r1: 1 })

    network(false)
    await useChatStore().loadMessages('r1')
    expect(states()).toEqual(['a:sent', 'b:sent', 'c:sent'])
  })

  it('usunięcie na żywo w nieotwartym pokoju zabiera tylko tę wiadomość', async () => {
    fake.disk.set('r1', history)
    useChatStore().ensureRealtime()
    await live('delete', serverRow('a', 1))
    expect(onDisk()).toEqual(['b'])
  })

  it('wiadomość usunięta w trakcie czytania pamięci telefonu nie wraca, gdy strona się nie pobierze', async () => {
    fake.disk.set('r1', history)
    fake.pageFails = true
    let open = (): void => undefined
    fake.diskGate = new Promise<void>((resolve) => (open = resolve))
    const store = useChatStore()
    store.ensureRealtime()
    const loading = store.loadMessages('r1')
    const removed = live('delete', serverRow('a', 1))
    await idle()
    open()
    await Promise.all([loading, removed])
    await idle()
    expect(states()).toEqual(['b:sent'])
    expect(onDisk()).toEqual(['b'])
  })

  it('po wylogowaniu zapisana historia nie wraca na ekran', async () => {
    fake.disk.set('r1', history)
    let open = (): void => undefined
    fake.diskGate = new Promise<void>((resolve) => (open = resolve))
    const store = useChatStore()
    store.ensureRealtime()
    const pending = live('create', serverRow('c', 3))
    await idle()
    store.resetState()
    open()
    await pending
    await idle()
    expect(store.messagesByRoom).toEqual({})
    // Zatrzymanie czatu w trakcie czytania pamięci nie zastępuje historii pustą listą.
    expect(onDisk()).toEqual(['a', 'b'])
  })
})

describe('„Ponów" w banerze po zmianie klucza pokoju (#800)', () => {
  /** Wiadomość z kolejki po ponownym uruchomieniu aplikacji: w pokoju nie ma już jej kopii. */
  const queuedBeforeRotation = async () => {
    network(false)
    await useChatStore().sendText('r1', 'Jestem')
    fake.keyVersion = 2
    setActivePinia(createPinia())
    useChatStore()
    network(true)
    return (await writeQueue.list())[0]!
  }

  it('szyfruje aktualnym kluczem i zapisuje jedną wiadomość', async () => {
    const entry = await queuedBeforeRotation()
    await writeQueue.flush('u1')
    expect(fake.rows).toMatchObject([{ body: '', key_version: 2 }])
    expect(String(fake.rows[0]!.ciphertext)).toContain('Jestem')
    expect(fake.keys.has(entry.idempotencyKey)).toBe(true)
    expect(await writeQueue.list()).toEqual([])
  })

  it('zginęła odpowiedź na nowy szyfrogram: następna próba nie tworzy drugiej wiadomości', async () => {
    const entry = await queuedBeforeRotation()
    fake.replies = [400, 'lost']
    await writeQueue.flush('u1')
    await writeQueue.retry(entry.id)
    await writeQueue.flush('u1')
    expect(fake.rows).toHaveLength(1)
    expect(await writeQueue.list()).toEqual([])
  })

  it('telefon nie ma jeszcze nowego klucza: wpis czeka, z powodem i bez jawnego tekstu', async () => {
    await queuedBeforeRotation()
    fake.hasRoomKey = false
    await writeQueue.flush('u1')
    const [entry] = await writeQueue.list()
    expect(entry).toMatchObject({ state: 'queued', attempts: 1, payload: { body: '', key_version: 1 } })
    expect(entry!.lastError).toContain('nowego klucza')
    fake.hasRoomKey = true
    await writeQueue.retry(entry!.id)
    await writeQueue.flush('u1')
    expect(fake.rows).toHaveLength(1)
  })

  it('stary klucz przepadł: wpis zostaje z powodem, nic nie wychodzi', async () => {
    await queuedBeforeRotation()
    fake.lostOldKey = true
    await writeQueue.flush('u1')
    const [entry] = await writeQueue.list()
    expect(entry).toMatchObject({ state: 'failed' })
    expect(entry!.lastError).toContain('odczytać')
    expect(fake.rows).toEqual([])
  })

  it('zmiana konta w trakcie: nic nie wychodzi z konta następnej osoby', async () => {
    await queuedBeforeRotation()
    let open = (): void => undefined
    fake.keyGate = new Promise<void>((resolve) => (open = resolve))
    const flushing = writeQueue.flush('u1')
    await idle()
    fake.userId = 'u2'
    open()
    await flushing
    expect(fake.posts).toBe(1)
    expect(await writeQueue.list()).toMatchObject([{ state: 'queued', attempts: 0 }])
  })

  it.each([
    ['osoba nie jest już w pokoju', 'no_access'],
    ['serwer nie podał stanu klucza', undefined],
  ])('%s: zostaje powód z serwera, wpis nie czeka na klucz', async (_name, state) => {
    await queuedBeforeRotation()
    fake.hasRoomKey = false
    fake.noKeyState = state
    fake.replies = [400]
    await writeQueue.flush('u1')
    expect(await writeQueue.list()).toMatchObject([{ state: 'failed', lastError: 'Odmowa' }])
  })

  it('bez ponownego uruchomienia: zdarzenie na żywo zastępuje kopię, choć zginęła odpowiedź', async () => {
    network(false)
    const store = useChatStore()
    store.ensureRealtime()
    await store.sendText('r1', 'Jestem')
    fake.keyVersion = 2
    network(true)
    fake.replies = [400, 'lost']
    await writeQueue.flush('u1')
    await live('create', fake.rows[0]!)
    expect(states()).toEqual(['Jestem:sent'])
  })

  it('odmowa z innego powodu przy aktualnym kluczu zostaje odmową', async () => {
    await queuedBeforeRotation()
    fake.keyVersion = 1
    fake.replies = [400]
    await writeQueue.flush('u1')
    expect(fake.posts).toBe(1)
    expect(await writeQueue.list()).toMatchObject([{ state: 'failed', lastError: 'Odmowa' }])
  })
})

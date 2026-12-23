import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

/**
 * #762: głosy i reakcje przez prawdziwy store, repozytoria i kolejkę; atrapą jest tylko serwer
 * (`rows`), z tą samą odmową drugiego głosu co hook. Liczy się stan serwera po ostatnim przebiegu.
 */
interface Row {
  c: string
  id: string
  user: string
  [key: string]: unknown
}
const server = vi.hoisted(() => ({
  user: 'u1',
  rows: [] as Row[],
  next: 0,
  /** Operacja, której pierwsze wywołanie kończy się błędem o tym statusie (0 = brak sieci). */
  failOnce: null as { op: string; status: number } | null,
  /** Wstrzymuje zapis głosu na serwerze, żeby test zrobił coś w trakcie przebiegu kolejki. */
  hold: null as Promise<void> | null,
  /** Kto jest zalogowany, gdy przychodzi odpowiedź: '' = wylogowanie w trakcie żądania. */
  userAfter: null as string | null,
}))

vi.mock('@/router', () => ({ router: { currentRoute: { value: {} } } }))
vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pg1' }, activeId: 'pg1' }),
}))
vi.mock('@/features/chat/cache', () => ({
  loadRoomCache: async () => [],
  saveRoomCache: async () => undefined,
  clearAllChatCache: async () => undefined,
}))
vi.mock('@/stores/session', async () => {
  const { ApiError } =
    await vi.importActual<typeof import('@ordynariat/api-client')>('@ordynariat/api-client')
  const gate = (op: string): void => {
    if (server.failOnce?.op !== op) return
    const { status } = server.failOnce
    server.failOnce = null
    if (server.userAfter !== null) server.user = server.userAfter
    throw new ApiError('Błąd', status, status === 0 ? 'network' : 'server', 0, '', '', true)
  }
  const client = {
    list: async (c: string, { query }: { query: { filter: string; perPage?: string } }) => {
      gate('list')
      const wanted = [...query.filter.matchAll(/(\w+) = "([^"]*)"/g)]
      const items = server.rows.filter(
        (r) => r.c === c && wanted.every(([, key, value]) => r[key!] === value),
      )
      return { items: items.slice(0, Number(query.perPage ?? 30)) }
    },
    view: async (_c: string, id: string) => ({
      id,
      room: 'r1',
      question: 'Gdzie obiad?',
      options: [
        { id: 'o1', label: 'A' },
        { id: 'o2', label: 'B' },
      ],
      multi: false,
    }),
    create: async (c: string, data: Record<string, unknown>) => {
      gate('create')
      await server.hold
      const taken = c === 'chat_poll_votes' && server.rows.some((r) => r.c === c && r.user === server.user)
      if (taken) throw new ApiError('Możesz oddać tylko jeden głos.', 400)
      const row = { ...data, c, id: `id${(server.next += 1)}`, user: server.user, author: server.user }
      server.rows.push(row)
      if (server.userAfter !== null) server.user = server.userAfter
      return row
    },
    remove: async (_c: string, id: string) => {
      gate('remove')
      const index = server.rows.findIndex((r) => r.id === id)
      if (index < 0) throw new ApiError('Nie znaleziono.', 404)
      server.rows.splice(index, 1)
    },
    fileUrl: () => '',
  }
  return {
    sessionClient: client,
    useSessionStore: () => ({
      get userId() {
        return server.user
      },
      user: {},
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
const saved = (): string[] =>
  server.rows.map((r) => `${r.user}:${String(r.c === 'chat_reactions' ? r.emoji : r.option_id)}`)
const queued = async (): Promise<string[]> =>
  (await writeQueue.list()).map(({ payload, state }) => {
    const { optionId, emoji, undo } = payload as { optionId?: string; emoji?: string; undo?: boolean }
    return `${undo ? '-' : '+'}${optionId ?? emoji}:${state}`
  })
/** Kolejne wpisy muszą mieć różny czas utworzenia - kolejka sortuje po `createdAt`. */
const nextMs = () =>
  vi.waitUntil(
    (
      (from) => () =>
        Date.now() > from
    )(Date.now()),
    { interval: 1 },
  )
const flush = async (): Promise<void> => {
  await writeQueue.resetBackoff()
  await writeQueue.flush(server.user)
}
const vote = async (option: string): Promise<void> => {
  await useChatStore().votePoll('p1', option)
  await nextMs()
}
const react = async (): Promise<void> => {
  await useChatStore().toggleReaction('m1', '👍')
  await nextMs()
}
const shown = (): string[] => (useChatStore().votesByPoll['p1'] ?? []).map((v) => `${v.user}:${v.optionId}`)

describe('głos i reakcja przy słabym zasięgu (#762)', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    server.user = 'u1'
    server.rows = []
    server.failOnce = null
    server.hold = null
    server.userAfter = null
    network(true)
    await writeQueue.clear()
  })

  it.each([
    [1, false, ['u1:o1']],
    [2, false, []],
    [3, false, ['u1:o1']],
    [1, true, []],
    [2, true, ['u1:o1']],
    [3, true, []],
  ])('%i dotknięć bez zasięgu, głos na serwerze: %s', async (taps, own, expected) => {
    if (own) await vote('o1')
    network(false)
    for (let i = 0; i < taps; i++) await vote('o1')

    expect(shown()).toEqual(expected)
    expect(await queued()).toHaveLength(1)
    network(true)
    await flush()
    expect(saved()).toEqual(expected)
  })

  describe('zmiana osoby w trakcie żądania (#810)', () => {
    const owners = async (): Promise<string[]> =>
      (await writeQueue.list()).map((e) => `${e.ownerId}:${e.kind}`)

    it.each([
      ['wylogowanie', ''],
      ['inna osoba', 'u2'],
    ])('nieudany głos i reakcja czekają na osobę, która je oddała: %s', async (_name, next) => {
      server.userAfter = next
      server.failOnce = { op: 'create', status: 0 }
      await vote('o1')
      expect(await owners()).toEqual(['u1:chat.poll.vote'])
      expect(shown()).toEqual([])

      server.user = 'u1'
      server.failOnce = { op: 'create', status: 0 }
      await react()
      expect(await owners()).toEqual(['u1:chat.poll.vote', 'u1:chat.reaction.toggle'])
    })

    const newPoll = () => useChatStore().createPoll('r1', 'Kiedy?', ['Rano', 'Wieczorem'])
    const openRoom = (): void => {
      useChatStore().rooms = [{ id: 'r1', pilgrimage: 'pg1', group: '' }] as never
    }

    it('nieudana ankieta czeka na osobę, która ją założyła', async () => {
      openRoom()
      server.userAfter = 'u2'
      server.failOnce = { op: 'create', status: 0 }
      expect(await newPoll()).toMatchObject({ ok: false, queued: true })
      expect(await owners()).toEqual(['u1:chat.poll.create'])
    })

    it('wiadomość ankiety nie wychodzi z konta następnej osoby', async () => {
      openRoom()
      server.userAfter = 'u2'
      await newPoll()
      expect(server.rows.map((r) => `${r.c}:${r.user}`)).toEqual(['chat_polls:u1'])
      expect(await owners()).toEqual(['u1:chat.poll.create'])
    })
  })

  it('cofnięty głos nie wraca, gdy pierwsza wysyłka po powrocie sieci się nie uda', async () => {
    network(false)
    await vote('o1')
    await vote('o1')
    network(true)
    server.failOnce = { op: 'list', status: 0 }
    await flush()
    await flush()
    expect(saved()).toEqual([])
    expect(await queued()).toEqual([])
  })

  it('oddany na nowo głos nie ginie, gdy pierwsza wysyłka się nie uda', async () => {
    await vote('o1')
    network(false)
    await vote('o1')
    await vote('o1')
    network(true)
    server.failOnce = { op: 'list', status: 0 }
    await flush()
    await flush()
    expect(saved()).toEqual(['u1:o1'])
  })

  it('zaległe cofnięcie nie kasuje głosu oddanego później z siecią', async () => {
    await vote('o1')
    server.failOnce = { op: 'remove', status: 0 }
    await vote('o1')
    expect(await queued()).toEqual(['-o1:queued'])
    // Ekran pokazuje cofnięcie, więc kolejne dotknięcie oddaje głos i zastępuje wpis.
    await vote('o1')
    await flush()
    expect(saved()).toEqual(['u1:o1'])
    expect(await queued()).toEqual([])
  })

  it('zaległa reakcja daje się cofnąć z siecią, zanim zdąży wyjść', async () => {
    server.failOnce = { op: 'create', status: 0 }
    await react()
    expect(await queued()).toEqual(['+👍:queued'])
    await react()
    await flush()
    expect(saved()).toEqual([])
    expect(await queued()).toEqual([])
  })

  it('zmiana głosu bez zasięgu: B czeka, aż cofnięcie A dojdzie', async () => {
    await vote('o1')
    network(false)
    await vote('o1')
    await vote('o2')
    network(true)
    server.failOnce = { op: 'list', status: 0 }
    await flush()
    expect(await queued()).toEqual(['-o1:queued', '+o2:queued'])
    await flush()
    expect(saved()).toEqual(['u1:o2'])
  })

  it('wpis odrzucony przez serwer nie odwraca następnego dotknięcia', async () => {
    await vote('o1')
    network(false)
    await vote('o2')
    network(true)
    await flush()
    expect(await queued()).toEqual(['+o2:failed'])

    // Osoba cofa A z siecią, a potem oddaje głos na B bez zasięgu; ekran po odświeżeniu ankiety.
    await vote('o1')
    network(false)
    await vote('o2')
    network(true)
    await flush()
    expect(saved()).toEqual(['u1:o2'])
    expect(await queued()).toEqual([])
  })

  it('udany głos z siecią zabiera stary, odrzucony wpis, żeby „Wyślij ponownie” go nie powtórzyło', async () => {
    await vote('o1')
    network(false)
    await vote('o2')
    network(true)
    await flush()
    await vote('o1')
    await vote('o2')
    expect(saved()).toEqual(['u1:o2'])
    expect(await queued()).toEqual([])
  })

  it('bez zasięgu najpierw nowy głos, potem cofnięcie starego: na serwerze zostaje nowy', async () => {
    await vote('o1')
    network(false)
    await vote('o2')
    await vote('o1')
    expect(shown()).toEqual(['u1:o2'])
    network(true)
    await flush()
    expect(saved()).toEqual(['u1:o2'])
    expect(await queued()).toEqual([])
  })

  it('głos z siecią czeka na zaległe cofnięcie innej opcji tej ankiety', async () => {
    await vote('o1')
    server.failOnce = { op: 'remove', status: 0 }
    await vote('o1')
    await vote('o2')
    expect(shown()).toEqual(['u1:o2'])
    await flush()
    expect(saved()).toEqual(['u1:o2'])
    expect(await queued()).toEqual([])
  })

  it('cofnięcie w trakcie wysyłania głosu wychodzi samo, bez kolejnego zdarzenia', async () => {
    network(false)
    await vote('o1')
    network(true)
    let release = (): void => undefined
    server.hold = new Promise<void>((resolve) => (release = resolve))
    const running = flush()
    await nextMs()
    await vote('o1')
    release()
    await running
    await vi.waitUntil(async () => (await queued()).length === 0)
    expect(saved()).toEqual([])
  })

  it('błąd serwera przy kasowaniu zostawia cofnięcie w kolejce', async () => {
    await vote('o1')
    network(false)
    await vote('o1')
    network(true)
    server.failOnce = { op: 'remove', status: 500 }
    await flush()
    expect(await queued()).toEqual(['-o1:queued'])
    await flush()
    expect(saved()).toEqual([])
  })

  it('głos i reakcja innej osoby nie zmieniają kierunku i zostają na serwerze', async () => {
    server.rows = [
      { c: 'chat_reactions', id: 'x1', user: 'u2', message: 'm1', emoji: '👍' },
      { c: 'chat_poll_votes', id: 'x2', user: 'u2', poll: 'p1', option_id: 'o1' },
    ]
    const store = useChatStore()
    await store.loadPoll('p1')
    await store.loadReactions('m1')
    network(false)
    await vote('o1')
    await react()
    expect((await queued()).sort()).toEqual(['+o1:queued', '+👍:queued'])
    await vote('o1')
    await react()
    network(true)
    await flush()
    expect(saved()).toEqual(['u2:👍', 'u2:o1'])
  })
})

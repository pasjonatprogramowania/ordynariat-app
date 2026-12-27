import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, ok } from '@ordynariat/shared'
import type { QueuedWrite, WriteSender } from '../types.js'
import {
  createIndexedDbStorage,
  createMemoryStorage,
  createWriteQueue,
  RETRY_BACKOFF_MS,
  WRITE_QUEUE_LIMIT,
  WRITE_QUEUE_MAX_ATTEMPTS,
} from '../writeQueue.js'

const networkFailure = () => fail({ kind: 'network' as const, message: 'Brak połączenia.', retryable: true })

const serverFailure = () =>
  fail({ kind: 'server' as const, message: 'Błąd serwera.', status: 500, retryable: true })

const senderReturning = (result: Awaited<ReturnType<WriteSender>>): WriteSender => vi.fn(async () => result)

describe('writeQueue', () => {
  it('wysyła operację dodaną offline dokładnie raz po flush()', async () => {
    const sent: QueuedWrite[] = []
    const queue = createWriteQueue(async (write) => {
      sent.push(write)
      return ok({ id: 'participant-1' })
    }, createMemoryStorage())

    const id = await queue.enqueue({
      kind: 'registration.submit',
      payload: { firstName: 'Jan' },
    })
    const report = await queue.flush()

    expect(report).toEqual({ sent: 1, remaining: 0, failed: [] })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.id).toBe(id)
    expect(await queue.pendingCount()).toBe(0)
  })

  it('nie wysyła wpisów innego użytkownika przy flushu', async () => {
    const sent: QueuedWrite[] = []
    const queue = createWriteQueue(async (write) => {
      sent.push(write)
      return ok({})
    }, createMemoryStorage())
    await queue.enqueue({ kind: 'registration.submit', payload: {}, ownerId: 'user-a' })
    await queue.enqueue({ kind: 'registration.submit', payload: {}, ownerId: 'user-b' })

    const report = await queue.flush('user-b')

    expect(report.sent).toBe(1)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.ownerId).toBe('user-b')
    expect(await queue.pendingCount()).toBe(1)
  })

  it('zachowuje klucz idempotencji między ponowieniami', async () => {
    vi.useFakeTimers()
    try {
      const keys: string[] = []
      const queue = createWriteQueue(async (write) => {
        keys.push(write.idempotencyKey)
        return networkFailure()
      }, createMemoryStorage())

      await queue.enqueue({
        kind: 'registration.submit',
        payload: {},
        idempotencyKey: 'key-from-first-attempt',
      })
      await queue.flush()
      await vi.advanceTimersByTimeAsync(RETRY_BACKOFF_MS[0])
      await queue.flush()

      expect(keys).toEqual(['key-from-first-attempt', 'key-from-first-attempt'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('bez podanego klucza zakłada własny, a dwa wpisy dostają różne klucze', async () => {
    const queue = createWriteQueue(senderReturning(ok(null)), createMemoryStorage())

    await queue.enqueue({ kind: 'registration.submit', payload: {} })
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    const [first, second] = await queue.list()
    expect(first?.idempotencyKey).toBeTruthy()
    expect(first?.idempotencyKey).not.toBe(second?.idempotencyKey)
  })

  it('po pięciu nieudanych próbach błędu serwera oznacza operację jako failed i nie usuwa jej', async () => {
    vi.useFakeTimers()
    try {
      const queue = createWriteQueue(senderReturning(serverFailure()), createMemoryStorage())
      await queue.enqueue({ kind: 'registration.submit', payload: {} })

      for (let attempt = 0; attempt < WRITE_QUEUE_MAX_ATTEMPTS; attempt += 1) {
        await queue.flush()
        const delay = RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)] ?? 0
        await vi.advanceTimersByTimeAsync(delay)
      }

      const report = await queue.flush()
      expect(report.remaining).toBe(1)
      expect(report.failed.some((entry) => entry.reason === 'Błąd serwera.')).toBe(true)
      expect(await queue.pendingCount()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('błędy sieci nie zwiększają liczby prób i nie oznaczają wpisu jako failed', async () => {
    vi.useFakeTimers()
    try {
      const queue = createWriteQueue(senderReturning(networkFailure()), createMemoryStorage())
      await queue.enqueue({ kind: 'registration.submit', payload: {} })

      for (let attempt = 0; attempt < WRITE_QUEUE_MAX_ATTEMPTS + 3; attempt += 1) {
        await queue.flush()
        await vi.advanceTimersByTimeAsync(60_000)
      }

      const [entry] = await queue.list()
      expect(entry?.attempts).toBe(0)
      expect(entry?.state).toBe('queued')
      expect(entry?.lastError).toBe('Brak połączenia.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('po błędzie sieci sam ponawia po backoffie, bez nowego zdarzenia sieci', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const queue = createWriteQueue(async () => {
        calls += 1
        return networkFailure()
      }, createMemoryStorage())
      await queue.enqueue({ kind: 'registration.submit', payload: {} })

      await queue.flush()
      expect(calls).toBe(1)

      await vi.advanceTimersByTimeAsync(1_900)
      expect(calls).toBe(1)
      await vi.advanceTimersByTimeAsync(300)
      await vi.waitFor(() => expect(calls).toBe(2))
    } finally {
      vi.useRealTimers()
    }
  })

  it('timeout nie zwiększa liczby prób i nie oznacza wpisu jako failed', async () => {
    vi.useFakeTimers()
    try {
      const queue = createWriteQueue(
        senderReturning(fail({ kind: 'timeout' as const, message: 'Przekroczono czas.', retryable: true })),
        createMemoryStorage(),
      )
      await queue.enqueue({ kind: 'registration.submit', payload: {} })

      for (let attempt = 0; attempt < WRITE_QUEUE_MAX_ATTEMPTS + 1; attempt += 1) {
        await queue.flush()
        await vi.advanceTimersByTimeAsync(60_000)
      }

      const [entry] = await queue.list()
      expect(entry?.attempts).toBe(0)
      expect(entry?.state).toBe('queued')
    } finally {
      vi.useRealTimers()
    }
  })

  it('401 nie oznacza wpisu jako failed - czeka na ponowne logowanie', async () => {
    const queue = createWriteQueue(
      senderReturning(fail({ kind: 'unauthorized' as const, message: 'Sesja wygasła.', retryable: false })),
      createMemoryStorage(),
    )
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    await queue.flush()

    const [entry] = await queue.list()
    expect(entry?.state).toBe('queued')
    expect(entry?.attempts).toBe(0)
    expect(await queue.pendingCount()).toBe(1)
  })

  it('resetBackoff pozwala ponowić natychmiast po powrocie sieci', async () => {
    let nowMs = Date.parse('2026-01-01T00:00:00Z')
    let calls = 0
    const queue = createWriteQueue(
      async () => {
        calls += 1
        return networkFailure()
      },
      createMemoryStorage(),
      () => nowMs,
    )
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    await queue.flush()
    nowMs += 1_000
    await queue.flush()
    expect(calls).toBe(1)

    await queue.resetBackoff()
    await queue.flush()
    expect(calls).toBe(2)
  })

  it('dwa równoległe flush() nie wysyłają tej samej operacji dwa razy', async () => {
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const queue = createWriteQueue(async () => {
      calls += 1
      await gate
      return ok(null)
    }, createMemoryStorage())
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    const first = queue.flush()
    const second = queue.flush()
    release?.()
    await Promise.all([first, second])

    expect(calls).toBe(1)
    expect(await queue.pendingCount()).toBe(0)
  })

  it('clear() usuwa wszystkie wpisy', async () => {
    const queue = createWriteQueue(senderReturning(ok(null)), createMemoryStorage())
    await queue.enqueue({ kind: 'registration.submit', payload: {} })
    await queue.enqueue({ kind: 'participant.update', payload: {} })

    await queue.clear()

    expect(await queue.pendingCount()).toBe(0)
  })

  it('błąd validation nie jest ponawiany i nie zwiększa liczby prób', async () => {
    const queue = createWriteQueue(
      senderReturning(
        fail({ kind: 'validation' as const, message: 'Brak wymaganego pola.', retryable: false }),
      ),
      createMemoryStorage(),
    )
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    const report = await queue.flush()

    expect(report.failed).toEqual([{ id: expect.any(String), reason: 'Brak wymaganego pola.' }])
    expect(await queue.pendingCount()).toBe(1)
  })

  it('przy odmowie serwera zapisuje jego komunikat w lastError, nie ogólny tekst statusu', async () => {
    const queue = createWriteQueue(
      senderReturning(
        fail({
          kind: 'forbidden' as const,
          message: 'Brak uprawnień do tej operacji.',
          serverMessage: 'Czat jest wyłączony w tej pielgrzymce.',
          retryable: false,
        }),
      ),
      createMemoryStorage(),
    )
    await queue.enqueue({ kind: 'chat.message.send', payload: {} })

    const report = await queue.flush()

    const [entry] = await queue.list()
    expect(entry?.state).toBe('failed')
    expect(entry?.lastError).toBe('Czat jest wyłączony w tej pielgrzymce.')
    expect(report.failed[0]?.reason).toBe('Czat jest wyłączony w tej pielgrzymce.')
  })

  it('poza czatem odmowa 403 zachowuje ogólny komunikat, nie tekst serwera', async () => {
    const queue = createWriteQueue(
      senderReturning(
        fail({
          kind: 'forbidden' as const,
          message: 'Brak uprawnień do tej operacji.',
          serverMessage: 'Pole jest zablokowane.',
          status: 403,
          retryable: false,
        }),
      ),
      createMemoryStorage(),
    )
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    const report = await queue.flush()

    const [entry] = await queue.list()
    expect(entry?.lastError).toBe('Brak uprawnień do tej operacji.')
    expect(report.failed[0]?.reason).toBe('Brak uprawnień do tej operacji.')
  })

  it('błąd network nie zwiększa attempts (A-04)', async () => {
    const storage = createMemoryStorage()
    const queue = createWriteQueue(senderReturning(networkFailure()), storage)
    await queue.enqueue({ kind: 'registration.submit', payload: {} })

    await queue.flush()

    const [entry] = await storage.getAll()
    expect(entry?.attempts).toBe(0)
  })

  it('subscribe informuje o zmianie liczby oczekujących operacji', async () => {
    const queue = createWriteQueue(senderReturning(ok(null)), createMemoryStorage())
    const counts: number[] = []
    const unsubscribe = queue.subscribe((count) => counts.push(count))

    await queue.enqueue({ kind: 'registration.submit', payload: {} })
    await vi.waitFor(() => expect(counts.at(-1)).toBe(1))
    await queue.flush()
    await vi.waitFor(() => expect(counts.at(-1)).toBe(0))
    unsubscribe()
  })

  it('brak miejsca w magazynie daje czytelny błąd zamiast cichej utraty zapisu', async () => {
    const storage = createMemoryStorage()
    storage.put = async () => {
      throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
    }
    const queue = createWriteQueue(senderReturning(ok(null)), storage)

    await expect(queue.enqueue({ kind: 'registration.submit', payload: {} })).rejects.toThrow(
      'Brak miejsca na urządzeniu',
    )
    expect(await queue.pendingCount()).toBe(0)
  })

  it('#762: wpis odrzucony w trakcie wysyłki nie wychodzi i nie wraca do kolejki', async () => {
    const sent: string[] = []
    const ids: string[] = []
    const queue = createWriteQueue(async (write) => {
      sent.push(write.id)
      // Użytkownik zmienia zdanie, gdy pierwszy wpis jest w drodze.
      for (const id of ids) await queue.discard(id)
      return networkFailure()
    }, createMemoryStorage())
    ids.push(await queue.enqueue({ kind: 'chat.message.send', payload: { n: 1 } }))
    ids.push(await queue.enqueue({ kind: 'chat.message.send', payload: { n: 2 } }))

    const report = await queue.flush()

    expect(sent).toHaveLength(1)
    expect(report.remaining).toBe(0)
    expect(await queue.list()).toEqual([])
  })

  it('#762: dwa żądania wysłania przy timeoutach nie zapętlają kolejki', async () => {
    vi.useFakeTimers()
    try {
      const sender = vi.fn<WriteSender>(async () => {
        await new Promise((resolve) => setTimeout(resolve, 3_000))
        return fail({ kind: 'timeout' as const, message: 'Serwer nie odpowiada.', retryable: true })
      })
      const queue = createWriteQueue(sender, createMemoryStorage())
      await queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId: 'u1' })
      // Zdarzenie `online`: baner i reconnect wołają `flush` niezależnie od siebie.
      const settled = vi.fn()
      void queue.flush().then(settled)
      void queue.flush('u1')
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(settled).toHaveBeenCalled()
      // Przebieg, przebieg na drugie żądanie i jedna automatyczna próba.
      expect(sender).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('#762: żądanie w trakcie automatycznej próby dostaje własne ponowienie', async () => {
    vi.useFakeTimers()
    try {
      const sender = vi.fn<WriteSender>(async () => {
        await new Promise((resolve) => setTimeout(resolve, 3_000))
        return fail({ kind: 'timeout' as const, message: 'Serwer nie odpowiada.', retryable: true })
      })
      const queue = createWriteQueue(sender, createMemoryStorage())
      await queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId: 'u1' })
      await Promise.all([queue.flush('u1'), vi.advanceTimersByTimeAsync(3_000)])
      // Trwa automatyczna próba, gdy osoba wysyła coś jeszcze.
      await vi.advanceTimersByTimeAsync(1_000)
      expect(sender).toHaveBeenCalledTimes(2)
      await queue.enqueue({ kind: 'chat.message.send', payload: { later: true }, ownerId: 'u1' })
      void queue.flush('u1')
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      const later = sender.mock.calls.filter(([write]) => (write.payload as { later?: boolean }).later)
      expect(later).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('#762: głos poprzedniej osoby na telefonie nie wstrzymuje głosu następnej', async () => {
    const sender = vi.fn<WriteSender>(async ({ ownerId }) =>
      ownerId === 'u1'
        ? fail({ kind: 'unauthorized' as const, message: 'Inna osoba.', retryable: false })
        : ok({}),
    )
    const queue = createWriteQueue(sender, createMemoryStorage())
    const vote = (ownerId: string, undo: boolean) =>
      queue.enqueue({ kind: 'chat.poll.vote', payload: { poll: 'p1', optionId: 'o1', undo }, ownerId })
    await vote('u2', false)
    await vote('u1', true)
    await queue.flush()
    expect((await queue.list()).map(({ ownerId }) => ownerId)).toEqual(['u1'])
  })

  it('#768: pełna kolejka jednej osoby nie blokuje drugiej na tym samym telefonie', async () => {
    const queue = createWriteQueue(senderReturning(ok(null)), createMemoryStorage())
    for (let n = 0; n < WRITE_QUEUE_LIMIT; n++) {
      await queue.enqueue({ kind: 'chat.message.send', payload: { n }, ownerId: 'user-a' })
    }

    await expect(
      queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId: 'user-a' }),
    ).rejects.toThrow('pełna')
    await expect(
      queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId: 'user-b' }),
    ).resolves.toBeTruthy()
  })

  it('#762: wpis odrzucony w chwili zapisu nieudanej próby nie wraca do kolejki', async () => {
    const storage = createMemoryStorage()
    const readAll = storage.getAll
    let discardOnRead = false
    const queue = createWriteQueue(async () => {
      discardOnRead = true
      return networkFailure()
    }, storage)
    const id = await queue.enqueue({ kind: 'chat.message.send', payload: {} })
    storage.getAll = async () => {
      const entries = await readAll()
      if (discardOnRead) {
        // Kolejka już sprawdziła, że wpis istnieje, a jeszcze go nie zapisała.
        discardOnRead = false
        void queue.discard(id)
      }
      return entries
    }

    await queue.flush()

    await vi.waitFor(async () => expect(await queue.list()).toEqual([]))
  })

  it('#762: wpis odrzucony w trakcie resetBackoff nie wraca do kolejki', async () => {
    const storage = createMemoryStorage()
    const queue = createWriteQueue(senderReturning(networkFailure()), storage)
    const id = await queue.enqueue({ kind: 'chat.message.send', payload: {} })
    await queue.flush()
    const readAll = storage.getAll
    storage.getAll = async () => {
      storage.getAll = readAll
      const entries = await readAll()
      void queue.discard(id)
      return entries
    }

    await queue.resetBackoff()

    await vi.waitFor(async () => expect(await queue.list()).toEqual([]))
  })

  it('prośba o wysłanie w chwili, gdy przebieg się kończy, nie ginie', async () => {
    // W pamięci cały przebieg to kilkanaście mikrozadań; prośba trafia kolejno w każde z nich.
    for (let microtasks = 0; microtasks < 40; microtasks += 1) {
      const sender = vi.fn<WriteSender>(async () => ok(null))
      const queue = createWriteQueue(sender, createMemoryStorage())
      await queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId: 'anna' })

      const running = queue.flush('jan')
      for (let n = 0; n < microtasks; n += 1) await Promise.resolve()
      await Promise.all([running, queue.flush('anna')])

      expect(sender, `prośba po ${microtasks} mikrozadaniach`).toHaveBeenCalledTimes(1)
    }
  })

  it('#768: prośby dwóch kont w trakcie przebiegu nie wysyłają wpisów trzeciego', async () => {
    const sender = vi.fn<WriteSender>(async () => ok(null))
    const queue = createWriteQueue(sender, createMemoryStorage())
    for (const ownerId of ['anna', 'jan', 'ewa']) {
      await queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId })
    }

    await Promise.all([queue.flush('anna'), queue.flush('anna'), queue.flush('jan')])

    expect(sender.mock.calls.map(([{ ownerId }]) => ownerId)).toEqual(['anna', 'jan'])
  })

  it('wpisy z tej samej milisekundy wychodzą w kolejności dodania', async () => {
    const storage = createMemoryStorage()
    const readAll = storage.getAll
    // IndexedDB oddaje wpisy według losowego id, więc kolejność magazynu nic nie znaczy.
    storage.getAll = async () => (await readAll()).reverse()
    const sender = vi.fn<WriteSender>(async () => ok(null))
    const queue = createWriteQueue(sender, storage, () => Date.parse('2026-01-01T00:00:00Z'))
    for (const n of [1, 2, 3]) await queue.enqueue({ kind: 'chat.message.send', payload: { n } })

    await queue.flush()

    expect(sender.mock.calls.map(([{ payload }]) => payload)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
  })

  it('magazyn w pamięci jest oznaczony jako ulotny', () => {
    const queue = createWriteQueue(senderReturning(ok(null)), createMemoryStorage())

    expect(queue.storageKind()).toBe('memory')
  })

  it('gdy IndexedDB nie otwiera się, kolejka działa w pamięci', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('IndexedDB zablokowana')
      },
    })
    try {
      const storage = createIndexedDbStorage(50)
      const queue = createWriteQueue(senderReturning(ok(null)), storage)

      await queue.enqueue({ kind: 'registration.submit', payload: {} })

      expect(await queue.pendingCount()).toBe(1)
      expect(queue.storageKind()).toBe('memory')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  describe('baza zamknięta w trakcie działania', () => {
    interface FakeDb {
      onclose: (() => void) | null
      onversionchange: (() => void) | null
      close: () => void
      kill: () => void
    }

    /** Mała atrapa IndexedDB: wpisy są wspólne, a zamknięte połączenie rzuca jak przeglądarka. */
    const stubDatabase = (failWith?: string) => {
      const rows = new Map<string, QueuedWrite>()
      const opened: FakeDb[] = []
      const succeed = <T>(result: T) => {
        const request = { result, onsuccess: null as (() => void) | null }
        queueMicrotask(() => request.onsuccess?.())
        return request
      }
      const open = vi.fn(() => {
        let closed = false
        const db = {
          onclose: null,
          onversionchange: null,
          close: () => {
            closed = true
          },
          kill: () => {
            closed = true
          },
          transaction: () => {
            if (closed) throw new DOMException('Połączenie zamknięte', 'InvalidStateError')
            if (failWith) throw new DOMException('Błąd zapisu', failWith)
            return {
              objectStore: () => ({
                getAll: () => succeed([...rows.values()]),
                put: (write: QueuedWrite) => succeed(void rows.set(write.id, write)),
              }),
            }
          },
        }
        opened.push(db)
        return succeed(db)
      })
      vi.stubGlobal('indexedDB', { open })
      return { open, opened }
    }

    const enqueueOne = (queue: ReturnType<typeof createWriteQueue>) =>
      queue.enqueue({ kind: 'registration.submit', payload: {} })

    afterEach(() => vi.unstubAllGlobals())

    it.each<[string, (db: FakeDb) => void]>([
      ['bez zdarzenia', (db) => db.kill()],
      [
        'ze zdarzeniem close',
        (db) => {
          db.kill()
          db.onclose?.()
        },
      ],
      ['przez inną kartę', (db) => db.onversionchange?.()],
    ])('otwiera się ponownie, a oba wpisy zostają (%s)', async (_name, close) => {
      const { open, opened } = stubDatabase()
      const queue = createWriteQueue(senderReturning(ok(null)), createIndexedDbStorage(50))
      await enqueueOne(queue)

      close(opened[0]!)
      await enqueueOne(queue)

      expect(await queue.pendingCount()).toBe(2)
      expect(queue.storageKind()).toBe('indexeddb')
      expect(open).toHaveBeenCalledTimes(2)
    })

    it('późne zamknięcie starego połączenia nie kasuje nowego', async () => {
      const { open, opened } = stubDatabase()
      const queue = createWriteQueue(senderReturning(ok(null)), createIndexedDbStorage(50))
      await enqueueOne(queue)
      opened[0]!.kill()
      await enqueueOne(queue)

      opened[0]!.onclose?.()
      await enqueueOne(queue)

      expect(open).toHaveBeenCalledTimes(2)
    })

    it('brak miejsca nie otwiera bazy ponownie i nie przechodzi na pamięć', async () => {
      const { open } = stubDatabase('QuotaExceededError')
      const storage = createIndexedDbStorage(50)

      await expect(storage.getAll()).rejects.toMatchObject({ name: 'QuotaExceededError' })

      expect(open).toHaveBeenCalledTimes(1)
      expect(storage.kind).toBe('indexeddb')
    })
  })
})

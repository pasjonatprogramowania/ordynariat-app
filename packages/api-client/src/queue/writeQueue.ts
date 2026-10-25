/**
 * Kolejka zapisów wykonanych bez sieci (ADR-0005 § 4).
 *
 * Magazyn: IndexedDB `ordynariat-cache`, store `queue`. Gdy IndexedDB jest
 * niedostępna (tryb prywatny), kolejka działa w pamięci do końca sesji -
 * lepsze to niż utrata zapisu, ale bez trwałości po zamknięciu karty.
 *
 * Kontrakt: `id` i `idempotencyKey` powstają raz, przy dodaniu operacji,
 * i nie zmieniają się przy ponowieniach. Dzięki temu serwer może odrzucić
 * duplikat na podstawie `X-Idempotency-Key`.
 */
import { fail, type Result } from '@ordynariat/shared'
import type { EnqueueInput, FlushFailure, FlushReport, QueuedWrite, WriteSender } from './types.js'

export const QUEUE_STORE = 'queue'
export const QUEUE_DB_NAME = 'ordynariat-cache'
export const WRITE_QUEUE_LIMIT = 50
export const WRITE_QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const WRITE_QUEUE_MAX_ATTEMPTS = 5

/** Backoff po nieudanej próbie: 2 s, 8 s, 30 s, 2 min, 10 min. */
export const RETRY_BACKOFF_MS = [2_000, 8_000, 30_000, 120_000, 600_000] as const

export interface WriteQueueStorage {
  getAll(): Promise<QueuedWrite[]>
  put(write: QueuedWrite): Promise<void>
  delete(id: string): Promise<void>
  clear(): Promise<void>
}

const randomId = (): string =>
  typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export const createMemoryStorage = (seed: QueuedWrite[] = []): WriteQueueStorage => {
  const entries = new Map(seed.map((write) => [write.id, write]))
  return {
    getAll: async () => [...entries.values()],
    put: async (write) => {
      entries.set(write.id, write)
    },
    delete: async (id) => {
      entries.delete(id)
    },
    clear: async () => {
      entries.clear()
    },
  }
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(QUEUE_DB_NAME, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(QUEUE_STORE)) {
        database.createObjectStore(QUEUE_STORE, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Nie udało się otworzyć IndexedDB.'))
  })

export const createIndexedDbStorage = (): WriteQueueStorage => {
  let database: Promise<IDBDatabase> | null = null
  const db = (): Promise<IDBDatabase> => (database ??= openDatabase())

  const run = async <T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const connection = await db()
    return new Promise<T>((resolve, reject) => {
      const transaction = connection.transaction(QUEUE_STORE, mode)
      const request = operation(transaction.objectStore(QUEUE_STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Operacja IndexedDB nie powiodła się.'))
    })
  }

  return {
    getAll: () => run<QueuedWrite[]>('readonly', (store) => store.getAll() as IDBRequest<QueuedWrite[]>),
    put: async (write) => {
      await run('readwrite', (store) => store.put(write))
    },
    delete: async (id) => {
      await run('readwrite', (store) => store.delete(id))
    },
    clear: async () => {
      await run('readwrite', (store) => store.clear())
    },
  }
}

const defaultStorage = (): WriteQueueStorage => {
  try {
    if (typeof indexedDB !== 'undefined') return createIndexedDbStorage()
  } catch {
    /* IndexedDB zablokowana - pamięć */
  }
  return createMemoryStorage()
}

export interface WriteQueue {
  enqueue(input: EnqueueInput): Promise<string>
  flush(): Promise<FlushReport>
  list(): Promise<QueuedWrite[]>
  pendingCount(): Promise<number>
  subscribe(listener: (count: number) => void): () => void
  clear(): Promise<void>
  discard(id: string): Promise<void>
  retry(id: string): Promise<void>
}

const retryDelay = (attempts: number): number =>
  RETRY_BACKOFF_MS[Math.min(Math.max(attempts - 1, 0), RETRY_BACKOFF_MS.length - 1)] ?? 600_000

const isExpired = (write: QueuedWrite, nowMs: number): boolean => {
  const createdAt = Date.parse(write.createdAt)
  return !Number.isFinite(createdAt) || nowMs - createdAt > WRITE_QUEUE_MAX_AGE_MS
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Nie udało się wysłać zapisu.'

export const createWriteQueue = (
  sender: WriteSender,
  storage: WriteQueueStorage = defaultStorage(),
  now: () => number = Date.now,
): WriteQueue => {
  const listeners = new Set<(count: number) => void>()
  let inFlight: Promise<FlushReport> | null = null

  const notify = (): void => {
    if (listeners.size === 0) return
    void storage
      .getAll()
      .then((entries) => {
        for (const listener of listeners) listener(entries.length)
      })
      .catch(() => undefined)
  }

  const purgeExpired = async (nowMs: number): Promise<QueuedWrite[]> => {
    const all = await storage.getAll()
    const kept: QueuedWrite[] = []
    for (const write of all) {
      if (isExpired(write, nowMs)) await storage.delete(write.id)
      else kept.push(write)
    }
    return kept
  }

  const enqueue = async (input: EnqueueInput): Promise<string> => {
    const nowMs = now()
    const all = await purgeExpired(nowMs)
    if (all.length >= WRITE_QUEUE_LIMIT) {
      throw new Error('Kolejka zapisów jest pełna. Połącz się z siecią i spróbuj ponownie.')
    }
    const write: QueuedWrite = {
      id: randomId(),
      kind: input.kind,
      payload: input.payload,
      idempotencyKey: input.idempotencyKey ?? randomId(),
      createdAt: new Date(nowMs).toISOString(),
      attempts: 0,
      lastError: null,
      state: 'queued',
      nextAttemptAt: null,
    }
    await storage.put(write)
    notify()
    return write.id
  }

  const runFlush = async (): Promise<FlushReport> => {
    const nowMs = now()
    const all = await purgeExpired(nowMs)
    all.sort((left, right) => left.createdAt.localeCompare(right.createdAt))

    let sent = 0
    const failed: FlushFailure[] = []

    for (const write of all) {
      if (write.state === 'failed') {
        failed.push({ id: write.id, reason: write.lastError ?? 'Zapis odrzucony.' })
        continue
      }
      if (write.nextAttemptAt && Date.parse(write.nextAttemptAt) > nowMs) continue

      let result: Result<unknown>
      try {
        result = await sender(write)
      } catch (error) {
        result = fail({ kind: 'network', message: messageOf(error), retryable: true })
      }

      if (result.ok) {
        await storage.delete(write.id)
        sent += 1
        continue
      }

      const attempts = result.error.retryable ? write.attempts + 1 : write.attempts
      const rejected = !result.error.retryable || attempts >= WRITE_QUEUE_MAX_ATTEMPTS
      const next: QueuedWrite = {
        ...write,
        attempts,
        lastError: result.error.message,
        state: rejected ? 'failed' : 'queued',
        nextAttemptAt: rejected ? null : new Date(nowMs + retryDelay(attempts)).toISOString(),
      }
      await storage.put(next)
      if (rejected) failed.push({ id: write.id, reason: result.error.message })
    }

    const remaining = (await storage.getAll()).length
    notify()
    return { sent, remaining, failed }
  }

  const flush = (): Promise<FlushReport> => {
    if (inFlight) return inFlight
    const promise = runFlush().finally(() => {
      if (inFlight === promise) inFlight = null
    })
    inFlight = promise
    return promise
  }

  const update = async (id: string, patch: Partial<QueuedWrite>): Promise<void> => {
    const all = await storage.getAll()
    const write = all.find((entry) => entry.id === id)
    if (!write) return
    await storage.put({ ...write, ...patch })
    notify()
  }

  return {
    enqueue,
    flush,
    list: () => storage.getAll(),
    pendingCount: async () => (await storage.getAll()).length,
    subscribe: (listener) => {
      listeners.add(listener)
      void storage
        .getAll()
        .then((entries) => listener(entries.length))
        .catch(() => undefined)
      return () => listeners.delete(listener)
    },
    clear: async () => {
      await storage.clear()
      notify()
    },
    discard: async (id) => {
      await storage.delete(id)
      notify()
    },
    retry: (id) => update(id, { attempts: 0, state: 'queued', lastError: null, nextAttemptAt: null }),
  }
}

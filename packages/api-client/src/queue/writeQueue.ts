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
import { fail, logger, type AppErrorKind, type Result } from '@ordynariat/shared'
import { isQuotaExceededError } from '../storage.js'
import type { EnqueueInput, FlushFailure, FlushReport, QueuedWrite, WriteSender } from './types.js'

export const QUEUE_STORE = 'queue'
export const QUEUE_DB_NAME = 'ordynariat-cache'
export const WRITE_QUEUE_LIMIT = 50
export const WRITE_QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const WRITE_QUEUE_MAX_ATTEMPTS = 5
/** Po tylu ms bez otwarcia IndexedDB kolejka przechodzi na pamięć. */
export const IDB_OPEN_TIMEOUT_MS = 3_000

/** Zegar cofnięty o więcej niż tyle to zmiana godziny w telefonie, a nie seria wpisów. */
const CREATED_AT_TIE_MS = 1_000

/** Backoff po nieudanej próbie: 2 s, 8 s, 30 s, 2 min, 10 min. */
export const RETRY_BACKOFF_MS = [2_000, 8_000, 30_000, 120_000, 600_000] as const

export type WriteQueueStorageKind = 'indexeddb' | 'memory'

export interface WriteQueueStorage {
  readonly kind?: WriteQueueStorageKind
  getAll(): Promise<QueuedWrite[]>
  put(write: QueuedWrite): Promise<void>
  delete(id: string): Promise<void>
  clear(): Promise<void>
}

const randomId = (): string =>
  typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

/**
 * Klucz idempotencji dla zapisu, który może trafić też do kolejki (#756):
 * pierwsza próba i ponowienie muszą nieść ten sam klucz, więc powstaje raz, przed nimi.
 */
export const newIdempotencyKey = (): string => randomId()

export const createMemoryStorage = (seed: QueuedWrite[] = []): WriteQueueStorage => {
  const entries = new Map(seed.map((write) => [write.id, write]))
  return {
    kind: 'memory',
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

const openDatabase = (timeoutMs: number, onClosed: () => void): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    let settled = false
    const finish = (action: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      action()
    }
    const timer = setTimeout(
      () => finish(() => reject(new Error('IndexedDB nie odpowiedziała w wyznaczonym czasie.'))),
      timeoutMs,
    )
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(QUEUE_DB_NAME, 1)
    } catch (error) {
      finish(() => reject(error))
      return
    }
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(QUEUE_STORE)) {
        database.createObjectStore(QUEUE_STORE, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        db.close()
        return
      }
      finish(() => {
        // Telefon potrafi zamknąć bazę aplikacji w tle; własne `close()` nie wywołuje `onclose`.
        db.onclose = onClosed
        db.onversionchange = () => {
          db.close()
          onClosed()
        }
        resolve(db)
      })
    }
    request.onerror = () =>
      finish(() => reject(request.error ?? new Error('Nie udało się otworzyć IndexedDB.')))
    request.onblocked = () =>
      finish(() => reject(new Error('IndexedDB jest zablokowana przez inną kartę aplikacji.')))
  })

/**
 * IndexedDB z trwałym fallbackiem do pamięci. Baza otwiera się od razu przy
 * starcie (A-04); gdy `open` zawiedzie, kolejka działa do końca sesji
 * w pamięci, a UI widzi `kind === 'memory'`. Błędy zapisu (np. brak miejsca)
 * NIE przełączają na pamięć - użytkownik musi zobaczyć, że zapis się nie udał.
 */
export const createIndexedDbStorage = (timeoutMs: number = IDB_OPEN_TIMEOUT_MS): WriteQueueStorage => {
  let database: Promise<IDBDatabase> | null = null
  let failed = false
  let memory: WriteQueueStorage | null = null

  const memoryStorage = (): WriteQueueStorage => (memory ??= createMemoryStorage())

  const forget = (closed: Promise<IDBDatabase> | null): void => {
    if (database === closed) database = null
  }

  const connection = async (): Promise<IDBDatabase | null> => {
    if (failed) return null
    try {
      if (!database) {
        // Późne zamknięcie starego połączenia nie może skasować nowego.
        const opened: Promise<IDBDatabase> = openDatabase(timeoutMs, () => forget(opened))
        database = opened
      }
      return await database
    } catch {
      failed = true
      // Bez treści wpisów - kolejka może zawierać dane osobowe.
      logger.warn({ event: 'queue.storage_fallback', reason: 'indexeddb-unavailable' })
      return null
    }
  }

  const run = <T>(
    db: IDBDatabase,
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(QUEUE_STORE, mode)
      const request = operation(transaction.objectStore(QUEUE_STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Operacja IndexedDB nie powiodła się.'))
    })

  const withDb = async <T>(
    idb: (db: IDBDatabase) => Promise<T>,
    fallback: (storage: WriteQueueStorage) => Promise<T>,
  ): Promise<T> => {
    const db = await connection()
    if (!db) return fallback(memoryStorage())
    const used = database
    try {
      return await idb(db)
    } catch (error) {
      // Tylko zamknięta baza: jedno ponowne otwarcie. Inne błędy (np. brak miejsca) widzi użytkownik.
      if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error
      forget(used)
      const reopened = await connection()
      return reopened ? idb(reopened) : fallback(memoryStorage())
    }
  }

  // Otwórz bazę przy inicjalizacji, a nie dopiero przy pierwszym zapisie.
  void connection()

  return {
    get kind() {
      return failed ? 'memory' : 'indexeddb'
    },
    getAll: () =>
      withDb(
        (db) => run<QueuedWrite[]>(db, 'readonly', (store) => store.getAll() as IDBRequest<QueuedWrite[]>),
        (storage) => storage.getAll(),
      ),
    put: (write) =>
      withDb(
        async (db) => {
          await run(db, 'readwrite', (store) => store.put(write))
        },
        (storage) => storage.put(write),
      ),
    delete: (id) =>
      withDb(
        async (db) => {
          await run(db, 'readwrite', (store) => store.delete(id))
        },
        (storage) => storage.delete(id),
      ),
    clear: () =>
      withDb(
        async (db) => {
          await run(db, 'readwrite', (store) => store.clear())
        },
        (storage) => storage.clear(),
      ),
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
  flush(ownerId?: string): Promise<FlushReport>
  list(): Promise<QueuedWrite[]>
  pendingCount(): Promise<number>
  subscribe(listener: (count: number) => void): () => void
  clear(): Promise<void>
  discard(id: string): Promise<void>
  retry(id: string): Promise<void>
  /** Po powrocie sieci: ponów natychmiast, bez czekania na backoff. */
  resetBackoff(): Promise<void>
  storageKind(): WriteQueueStorageKind
}

const retryDelay = (attempts: number): number =>
  RETRY_BACKOFF_MS[Math.min(Math.max(attempts - 1, 0), RETRY_BACKOFF_MS.length - 1)] ?? 600_000

const isExpired = (write: QueuedWrite, nowMs: number): boolean => {
  const createdAt = Date.parse(write.createdAt)
  return !Number.isFinite(createdAt) || nowMs - createdAt > WRITE_QUEUE_MAX_AGE_MS
}

/**
 * #762: głosy jednej osoby w jednej ankiecie idą po kolei - oddanie B przed cofnięciem A serwer
 * by odrzucił. Osoba jest w kluczu, bo na wspólnym telefonie czekają też wpisy poprzedniej.
 */
const pollOf = ({ kind, payload, ownerId }: QueuedWrite): string | undefined =>
  kind === 'chat.poll.vote' ? `${ownerId}:${(payload as { poll?: unknown } | null)?.poll}` : undefined

const isUndo = ({ payload }: QueuedWrite): boolean => (payload as { undo?: unknown } | null)?.undo === true

/**
 * Kolejność wysyłania: od najstarszego, ale w jednej ankiecie najpierw cofnięcia. Przy jednym
 * wyborze serwer odrzuca drugi głos, więc „B, potem cofnij A" musi wyjść jako „cofnij A, B".
 */
const inSendOrder = (writes: QueuedWrite[]): QueuedWrite[] => {
  const byTime = [...writes].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  const pollQueues = new Map<string | undefined, QueuedWrite[]>()
  for (const write of byTime) {
    const poll = pollOf(write)
    if (poll) pollQueues.set(poll, [...(pollQueues.get(poll) ?? []), write])
  }
  for (const queue of pollQueues.values())
    queue.sort((left, right) => Number(isUndo(right)) - Number(isUndo(left)))
  return byTime.map((write) => pollQueues.get(pollOf(write))?.shift() ?? write)
}

/** Konta, których wpisy wolno wysłać; `undefined` w zbiorze oznacza wszystkie. */
type Owners = ReadonlySet<string | undefined>

const covers = (owners: Owners, ownerId: string | undefined): boolean =>
  owners.has(undefined) || owners.has(ownerId)

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Nie udało się wysłać zapisu.'

/** Brak sieci i timeout nie zużywają limitu prób - to nie jest wina zapisu. */
const isOfflineError = (kind: AppErrorKind): boolean => kind === 'network' || kind === 'timeout'

export const createWriteQueue = (
  sender: WriteSender,
  storage: WriteQueueStorage = defaultStorage(),
  now: () => number = Date.now,
): WriteQueue => {
  const listeners = new Set<(count: number) => void>()
  let lastCreatedMs = 0
  let inFlight: Promise<FlushReport> | null = null
  /** Jedna automatyczna próba po backoffie - budzi kolejkę, gdy `online` wyprzedzi sieć. */
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  /** Prośba o wysłanie, która przyszła w trakcie przebiegu. */
  let rerun: { owners: Owners; allowRetry: boolean } | null = null

  /**
   * Zmiany wpisów idą po kolei. Bez tego usunięcie mogłoby trafić między odczyt a zapis innej
   * zmiany, a ona zapisałaby z powrotem wpis, który osoba właśnie odrzuciła (#762).
   */
  let lastChange: Promise<unknown> = Promise.resolve()
  const change = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = lastChange.then(operation)
    lastChange = result.catch(() => undefined)
    return result
  }

  const clearRetryTimer = (): void => {
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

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
      if (isExpired(write, nowMs)) await change(() => storage.delete(write.id))
      else kept.push(write)
    }
    return kept
  }

  const enqueue = async (input: EnqueueInput): Promise<string> => {
    const nowMs = now()
    // Wpisy z tej samej milisekundy dostają kolejne: IndexedDB oddaje je według losowego id,
    // więc przy równym `createdAt` kolejność wysyłania byłaby przypadkowa.
    const tied = nowMs <= lastCreatedMs && lastCreatedMs - nowMs < CREATED_AT_TIE_MS
    const createdMs = tied ? lastCreatedMs + 1 : nowMs
    lastCreatedMs = createdMs
    const all = await purgeExpired(nowMs)
    // #768: limit na konto - wpisy poprzedniej osoby nie mogą zablokować tej, która używa telefonu.
    if (all.filter((write) => write.ownerId === input.ownerId).length >= WRITE_QUEUE_LIMIT) {
      throw new Error('Kolejka zapisów jest pełna. Połącz się z siecią i spróbuj ponownie.')
    }
    const write: QueuedWrite = {
      id: randomId(),
      kind: input.kind,
      payload: input.payload,
      ownerId: input.ownerId,
      idempotencyKey: input.idempotencyKey ?? randomId(),
      createdAt: new Date(createdMs).toISOString(),
      attempts: 0,
      lastError: null,
      state: 'queued',
      nextAttemptAt: null,
    }
    try {
      await storage.put(write)
    } catch (error) {
      if (isQuotaExceededError(error)) {
        throw new Error('Brak miejsca na urządzeniu. Zwolnij miejsce i spróbuj ponownie.', { cause: error })
      }
      throw error
    }
    notify()
    return write.id
  }

  const runFlush = async (owners: Owners, allowRetry: boolean): Promise<FlushReport> => {
    const nowMs = now()
    const all = inSendOrder((await purgeExpired(nowMs)).filter((write) => covers(owners, write.ownerId)))

    let sent = 0
    const failed: FlushFailure[] = []
    const waitingPolls = new Set<string | undefined>()
    /** Wpis odrzucony w trakcie przebiegu (`discard`) nie wychodzi i nie wraca do kolejki. */
    const isKept = async ({ id }: QueuedWrite): Promise<boolean> =>
      (await storage.getAll()).some((entry) => entry.id === id)
    const keep = async (write: QueuedWrite): Promise<void> => {
      if (write.state === 'queued') waitingPolls.add(pollOf(write))
      await change(async () => {
        if (await isKept(write)) await storage.put(write)
      })
    }

    for (const write of all) {
      const poll = pollOf(write)
      if (write.state === 'failed') {
        failed.push({ id: write.id, reason: write.lastError ?? 'Zapis odrzucony.' })
        continue
      }
      if (poll && waitingPolls.has(poll)) continue
      if (write.nextAttemptAt && Date.parse(write.nextAttemptAt) > nowMs) {
        waitingPolls.add(poll)
        continue
      }
      if (!(await change(() => isKept(write)))) continue

      let result: Result<unknown>
      try {
        result = await sender(write)
      } catch (error) {
        result = fail({ kind: 'network', message: messageOf(error), retryable: true })
      }

      if (result.ok) {
        await change(() => storage.delete(write.id))
        sent += 1
        continue
      }

      const error = result.error
      // Komunikat serwera bywa konkretny („Czat jest wyłączony w tej pielgrzymce.”) tylko przy
      // odmowie czatu; poza czatem `message` to celowy, ogólny tekst statusu (ADR-0117).
      const reason =
        error.kind === 'forbidden' && write.kind.startsWith('chat.') && error.serverMessage
          ? error.serverMessage
          : error.message
      if (isOfflineError(error.kind)) {
        // Offline nie zużywa limitu prób i nie oznacza wpisu jako `failed`.
        await keep({
          ...write,
          lastError: reason,
          state: 'queued',
          nextAttemptAt: new Date(nowMs + retryDelay(write.attempts + 1)).toISOString(),
        })
        continue
      }
      if (error.kind === 'unauthorized') {
        // Wpis czeka na ponowne logowanie; 401 nie kasuje kolejki (A-04).
        await keep({
          ...write,
          lastError: reason,
          state: 'queued',
          nextAttemptAt: null,
        })
        continue
      }

      const attempts = error.retryable ? write.attempts + 1 : write.attempts
      const rejected = !error.retryable || attempts >= WRITE_QUEUE_MAX_ATTEMPTS
      const next: QueuedWrite = {
        ...write,
        attempts,
        lastError: reason,
        state: rejected ? 'failed' : 'queued',
        nextAttemptAt: rejected ? null : new Date(nowMs + retryDelay(attempts)).toISOString(),
      }
      await keep(next)
      if (rejected) failed.push({ id: write.id, reason })
    }

    const remainingEntries = await storage.getAll()
    notify()
    if (allowRetry) scheduleRetry(remainingEntries, owners)
    return { sent, remaining: remainingEntries.length, failed }
  }

  /**
   * Po nieudanej próbie budzi kolejkę o `nextAttemptAt`. Bez tego jeden błąd sieci
   * przy reconnect (zdarzenie `online` wyprzedza gotowość sieci) zostawia wpis
   * w kolejce do następnego zdarzenia. Tylko jedna automatyczna próba - kolejne
   * czekają na `online`, powrót do karty albo start aplikacji.
   */
  const scheduleRetry = (entries: QueuedWrite[], owners: Owners): void => {
    clearRetryTimer()
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const next = entries.reduce((earliest, write) => {
      if (write.state === 'failed' || !write.nextAttemptAt) return earliest
      if (!covers(owners, write.ownerId)) return earliest
      const at = Date.parse(write.nextAttemptAt)
      return Number.isFinite(at) && at < earliest ? at : earliest
    }, Number.POSITIVE_INFINITY)
    if (!Number.isFinite(next)) return
    retryTimer = setTimeout(
      () => {
        retryTimer = null
        void startFlush(owners, false)
      },
      // Kilka ms zapasu: setTimeout potrafi odpalić tuż przed `nextAttemptAt`,
      // a wtedy `runFlush` pominąłby wpis jako jeszcze w backoffie.
      Math.max(0, next - now()) + 100,
    )
  }

  const startFlush = (owners: Owners, allowRetry: boolean): Promise<FlushReport> => {
    if (inFlight) {
      // Trwający przebieg wczytał już listę: wpis dodany w międzyczasie zabierze następny.
      rerun = {
        // Tylko konta, które o to prosiły: dwie prośby nie mogą objąć wpisów trzeciej osoby (#768).
        owners: new Set([...(rerun?.owners ?? []), ...owners]),
        allowRetry: allowRetry || (rerun?.allowRetry ?? false),
      }
      return inFlight
    }
    clearRetryTimer()
    const passes = async (): Promise<FlushReport> => {
      try {
        let report = await runFlush(owners, allowRetry)
        while (rerun) {
          const next = rerun
          rerun = null
          // Zegar poprzedniego przebiegu odpaliłby w trakcie tego i prosił o kolejny, bez końca.
          clearRetryTimer()
          const later = await runFlush(next.owners, next.allowRetry)
          report = { ...later, sent: report.sent + later.sent }
        }
        return report
      } finally {
        // Od razu po sprawdzeniu `rerun`: prośba, która przyszłaby między nimi, przepadłaby.
        inFlight = null
        rerun = null
      }
    }
    const promise = passes()
    inFlight = promise
    return promise
  }

  const flush = (ownerId?: string): Promise<FlushReport> => startFlush(new Set([ownerId]), true)

  const update = (id: string, patch: Partial<QueuedWrite>): Promise<void> =>
    change(async () => {
      const all = await storage.getAll()
      const write = all.find((entry) => entry.id === id)
      if (!write) return
      await storage.put({ ...write, ...patch })
      notify()
    })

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
      clearRetryTimer()
      await change(() => storage.clear())
      notify()
    },
    discard: async (id) => {
      await change(() => storage.delete(id))
      notify()
    },
    retry: (id) => update(id, { attempts: 0, state: 'queued', lastError: null, nextAttemptAt: null }),
    resetBackoff: () =>
      change(async () => {
        const all = await storage.getAll()
        for (const write of all) {
          if (write.nextAttemptAt !== null) await storage.put({ ...write, nextAttemptAt: null })
        }
      }),
    storageKind: () => storage.kind ?? 'memory',
  }
}

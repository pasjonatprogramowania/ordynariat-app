/**
 * Świat testów własności kolejki: wirtualny zegar, magazyn zachowujący się jak IndexedDB,
 * serwer honorujący klucz idempotencji i telefon, na którym zmieniają się konta.
 * Bez prawdziwych timerów i sieci, więc ten sam ciąg zdarzeń zawsze daje ten sam przebieg.
 */
import { setImmediate as nextTask } from 'node:timers'
import { fail, ok, type Result } from '@ordynariat/shared'
import type { QueuedWrite, WriteKind } from '../types.js'
import {
  createWriteQueue,
  WRITE_QUEUE_MAX_AGE_MS,
  type WriteQueue,
  type WriteQueueStorage,
} from '../writeQueue.js'

const START_MS = Date.parse('2026-01-01T00:00:00Z')
const REQUEST_MS = 5

export const ACCOUNTS = ['anna', 'jan', 'anon'] as const
export type Account = (typeof ACCOUNTS)[number]
/** `lost`: serwer zapisał, ale odpowiedź nie wróciła. */
export type ServerMode = 'ok' | 'busy' | 'reject' | 'lost'

export type Step =
  | { do: 'enqueue'; kind: WriteKind; poll: string; undo: boolean; givenKey: boolean; flush: boolean }
  | { do: 'wait'; ms: number }
  | { do: 'network'; online: boolean }
  | { do: 'server'; mode: ServerMode }
  | { do: 'login'; account: Account }
  | { do: 'flushOwn' | 'sendNow' | 'reload' }
  | { do: 'discard' | 'retry'; pick: number }

interface TrackedWrite {
  n: number
  kind: WriteKind
  owner: Account
  enqueuedAt: number
  id: string | null
  sent: number
  confirmed: boolean
  discarded: boolean
}

export class VirtualClock {
  now = START_MS
  private sequence = 0
  private timers: { id: number; at: number; run: () => void }[] = []

  schedule = (run: () => void, ms = 0): number => {
    this.sequence += 1
    this.timers.push({ id: this.sequence, at: this.now + ms, run })
    return this.sequence
  }

  cancel = (id: number): void => {
    this.timers = this.timers.filter((timer) => timer.id !== id)
  }

  async advance(ms: number): Promise<void> {
    const end = this.now + ms
    for (;;) {
      // Dokończ mikrozadania, zanim ruszy następne zdarzenie.
      await new Promise<void>((resolve) => nextTask(resolve))
      const [next] = this.timers
        .filter(({ at }) => at <= end)
        .sort((left, right) => left.at - right.at || left.id - right.id)
      if (!next) break
      this.cancel(next.id)
      this.now = Math.max(this.now, next.at)
      next.run()
    }
    this.now = end
  }
}

/** Powtarzalny zamiennik `crypto.randomUUID`: kolejność id nie ma nic wspólnego z kolejnością dodania. */
export const createIds = (salt: number): (() => `${string}-${string}-${string}-${string}-${string}`) => {
  let state = salt
  const part = (): string => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)
    return ((mixed ^ (mixed >>> 14)) >>> 0).toString(16).padStart(8, '0')
  }
  return () => `${part()}-${part()}-${part()}-${part()}-${part()}`
}

/**
 * Magazyn wspólny dla kolejnych otwarć strony. Z opóźnieniem działa jak IndexedDB: operacje idą
 * po kolei, a `getAll` oddaje wpisy według id. Bez opóźnienia ma kolejność dodania, jak pamięć.
 */
export class Disk {
  readonly rows = new Map<string, QueuedWrite>()
  /** Id usuniętych wpisów i chwila usunięcia. */
  readonly removed = new Map<string, number>()
  /** Id wpisów zapisanych ponownie po usunięciu. */
  readonly resurrected: string[] = []
  private readyAt = 0

  constructor(
    private readonly clock: VirtualClock,
    private readonly delayMs: number,
  ) {}

  connect(page: { open: boolean } = { open: true }): WriteQueueStorage {
    const run = <T>(operation: () => T): Promise<T> =>
      new Promise((resolve) => {
        const execute = (): void => {
          if (page.open) resolve(operation())
        }
        if (this.delayMs === 0) return execute()
        this.readyAt = Math.max(this.readyAt, this.clock.now) + this.delayMs
        this.clock.schedule(execute, this.readyAt - this.clock.now)
      })
    const remove = (id: string): void => {
      if (this.rows.delete(id)) this.removed.set(id, this.clock.now)
    }
    return {
      getAll: () => run(() => structuredClone(this.all())),
      put: (write) =>
        run(() => {
          if (this.removed.has(write.id)) this.resurrected.push(write.id)
          this.rows.set(write.id, structuredClone(write))
        }),
      delete: (id) => run(() => remove(id)),
      clear: () => run(() => [...this.rows.keys()].forEach(remove)),
    }
  }

  private all(): QueuedWrite[] {
    const rows = [...this.rows.values()]
    return this.delayMs === 0 ? rows : rows.sort((left, right) => (left.id < right.id ? -1 : 1))
  }
}

export const numberOf = ({ payload }: Pick<QueuedWrite, 'payload'>): number => {
  if (typeof payload === 'object' && payload !== null && 'n' in payload && typeof payload.n === 'number') {
    return payload.n
  }
  throw new Error('Wpis bez numeru testowego.')
}

export const failure = (mode: 'offline' | 'busy' | 'reject' | 'foreign'): Result<never> => {
  if (mode === 'offline') return fail({ kind: 'network', message: 'Brak połączenia.', retryable: true })
  if (mode === 'busy') return fail({ kind: 'server', message: 'Błąd serwera.', status: 500, retryable: true })
  if (mode === 'foreign') return fail({ kind: 'unauthorized', message: 'Inna osoba.', retryable: false })
  return fail({ kind: 'validation', message: 'Zapis odrzucony.', status: 400, retryable: false })
}

export class QueueWorld {
  readonly clock = new VirtualClock()
  readonly disk: Disk
  readonly writes: TrackedWrite[] = []
  readonly problems: string[] = []
  online = true
  private account: Account = 'anna'
  private mode: ServerMode = 'ok'
  private readonly usedKeys = new Set<string>()
  /** Numery wpisów, które serwer naprawdę zapisał (powtórzony klucz nic nie dodaje). */
  private readonly effects: number[] = []
  /** `sending`: wpisy, na których odpowiedź strona właśnie czeka. */
  private page = { open: true, sending: new Set<number>() }
  private pageTimers: number[] = []
  private queue: WriteQueue

  constructor(diskDelayMs: number) {
    this.disk = new Disk(this.clock, diskDelayMs)
    this.queue = this.openPage()
  }

  /** Timery samej kolejki; giną razem ze stroną. */
  setTimeout = (run: () => void, ms?: number): number => {
    const id = this.clock.schedule(run, ms)
    this.pageTimers.push(id)
    return id
  }

  private openPage(): WriteQueue {
    return createWriteQueue(this.send, this.disk.connect(this.page), () => this.clock.now)
  }

  /** Te same zasady co `sendQueuedWrite` i `isOwnWrite` w `apps/web/src/app`. */
  private send = async (write: QueuedWrite): Promise<Result<unknown>> => {
    const tracked = this.tracked(numberOf(write))
    // Usunięcie w tej samej chwili co wysłanie to żądanie, które już wyszło.
    if ((this.disk.removed.get(write.id) ?? Infinity) < this.clock.now) {
      this.problems.push(`wpis ${tracked.n} wysłany po usunięciu`)
    }
    tracked.sent += 1
    const own = write.ownerId === this.account
    if (!own && !(write.ownerId === 'anon' && write.kind === 'registration.submit')) return failure('foreign')
    if (!this.online) return failure('offline')
    const { mode } = this
    const { sending } = this.page
    if (sending.has(tracked.n)) this.problems.push(`wpis ${tracked.n} wysłany dwa razy naraz`)
    sending.add(tracked.n)
    await new Promise<void>((resolve) => this.clock.schedule(resolve, REQUEST_MS))
    sending.delete(tracked.n)
    if (mode === 'busy' || mode === 'reject') return failure(mode)
    if (!this.usedKeys.has(write.idempotencyKey)) {
      this.usedKeys.add(write.idempotencyKey)
      this.effects.push(tracked.n)
    }
    if (mode === 'lost') throw new Error('Odpowiedź nie wróciła.')
    tracked.confirmed = true
    return ok(null)
  }

  private tracked(n: number): TrackedWrite {
    const write = this.writes[n]
    if (!write) throw new Error(`Nieznany wpis ${n}.`)
    return write
  }

  async run(step: Step): Promise<void> {
    switch (step.do) {
      case 'enqueue':
        this.enqueue(step)
        break
      case 'wait':
        await this.clock.advance(step.ms)
        break
      case 'network':
        this.online = step.online
        if (step.online) this.wake()
        break
      case 'server':
        this.mode = step.mode
        break
      case 'login':
        this.account = step.account
        this.wake()
        break
      case 'flushOwn':
        this.flush(this.account)
        break
      case 'sendNow':
        void this.queue.resetBackoff().then(() => this.flush())
        break
      case 'reload':
        // Przeglądarka nie zamyka strony między mikrozadaniami.
        await this.clock.advance(0)
        this.page.open = false
        this.page = { open: true, sending: new Set() }
        this.pageTimers.forEach(this.clock.cancel)
        this.pageTimers = []
        this.queue = this.openPage()
        break
      case 'discard': {
        const waiting = this.writes.filter(({ id, discarded }) => id && !discarded && this.disk.rows.has(id))
        const write = waiting[step.pick % waiting.length]
        if (!write?.id) break
        write.discarded = true
        void this.queue.discard(write.id)
        break
      }
      case 'retry': {
        const failed = [...this.disk.rows.values()].filter(({ state }) => state === 'failed')
        const write = failed[step.pick % failed.length]
        if (write) void this.queue.retry(write.id)
      }
    }
    this.checkNothingLost()
  }

  /** Jak `queueOutgoing` w czacie: po odłożeniu wpisu od razu prośba o wysłanie. */
  private enqueue(step: Extract<Step, { do: 'enqueue' }>): void {
    const n = this.writes.length
    const { kind, poll, undo } = step
    const write: TrackedWrite = {
      n,
      kind,
      owner: this.account,
      enqueuedAt: this.clock.now,
      id: null,
      sent: 0,
      confirmed: false,
      discarded: false,
    }
    this.writes.push(write)
    void this.queue
      .enqueue({
        kind,
        payload: kind === 'chat.poll.vote' ? { n, poll, undo } : { n },
        ownerId: write.owner,
        idempotencyKey: step.givenKey ? `klucz-${n}` : undefined,
      })
      .then((id) => {
        write.id = id
        if (step.flush && this.online) this.flush(write.owner)
      })
  }

  /** Jak `retryPendingWrites` w `appData.ts`: po powrocie sieci i po zalogowaniu. */
  private wake(): void {
    const { account } = this
    void this.queue.resetBackoff().then(() => this.flush(account))
  }

  /** Prośba o wysłanie obejmuje wpis przyjęty przed nią, także w trakcie trwającego przebiegu. */
  private flush(owner?: Account): void {
    // Głos może czekać na wcześniejszy głos tej samej osoby, więc go tu nie liczymy.
    const fresh = this.writes.filter(
      (write) =>
        write.id !== null &&
        write.sent === 0 &&
        write.kind !== 'chat.poll.vote' &&
        (owner === undefined || write.owner === owner),
    )
    void this.queue.flush(owner).then(() => {
      for (const write of fresh) {
        if (write.sent === 0 && !write.discarded && !this.isExpired(write)) {
          this.problems.push(`wpis ${write.n} pominięty mimo prośby o wysłanie`)
        }
      }
    })
  }

  private isExpired(write: TrackedWrite): boolean {
    return this.clock.now - write.enqueuedAt > WRITE_QUEUE_MAX_AGE_MS
  }

  /** Przyjęty wpis znika z magazynu tylko po potwierdzeniu, odrzuceniu przez osobę albo po 7 dniach. */
  private checkNothingLost(): void {
    for (const write of this.writes) {
      if (write.id === null || this.disk.rows.has(write.id)) continue
      if (!write.confirmed && !write.discarded && !this.isExpired(write)) {
        this.problems.push(`wpis ${write.n} zniknął bez potwierdzenia`)
      }
    }
  }

  /** Sieć i serwer działają, a każda osoba po kolei się loguje. */
  private async everyoneReturns(): Promise<void> {
    for (const account of ACCOUNTS) {
      await this.run({ do: 'login', account })
      await this.run({ do: 'wait', ms: 60_000 })
    }
  }

  /** Domyka historię i zwraca wszystkie złamane obietnice. */
  async finish(): Promise<string[]> {
    this.online = true
    this.mode = 'ok'
    await this.run({ do: 'wait', ms: 60_000 })
    await this.everyoneReturns()
    for (const row of [...this.disk.rows.values()]) {
      if (row.state !== 'failed' || !row.lastError) {
        this.problems.push(`wpis ${numberOf(row)} utknął w kolejce bez widocznego błędu`)
      }
      void this.queue.retry(row.id)
    }
    await this.everyoneReturns()
    for (const write of this.writes) {
      const count = this.effects.filter((n) => n === write.n).length
      if (count > 1) this.problems.push(`wpis ${write.n} zapisany na serwerze ${count} razy`)
      if (count === 0 && write.id && !write.discarded && !this.isExpired(write)) {
        this.problems.push(`wpis ${write.n} nigdy nie dotarł na serwer`)
      }
    }
    for (const id of this.disk.resurrected) {
      this.problems.push(`wpis ${this.writes.find((write) => write.id === id)?.n} wrócił po usunięciu`)
    }
    return [...new Set(this.problems)]
  }
}

import { describe, expect, it, vi } from 'vitest'
import { fail, ok } from '@ordynariat/shared'
import type { QueuedWrite, WriteSender } from '../types.js'
import {
  createMemoryStorage,
  createWriteQueue,
  RETRY_BACKOFF_MS,
  WRITE_QUEUE_MAX_ATTEMPTS,
} from '../writeQueue.js'

const retryableFailure = () =>
  fail({ kind: 'network' as const, message: 'Brak połączenia.', retryable: true })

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

  it('zachowuje klucz idempotencji między ponowieniami', async () => {
    vi.useFakeTimers()
    try {
      const keys: string[] = []
      const queue = createWriteQueue(async (write) => {
        keys.push(write.idempotencyKey)
        return retryableFailure()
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

  it('po pięciu nieudanych próbach oznacza operację jako failed i nie usuwa jej', async () => {
    vi.useFakeTimers()
    try {
      const queue = createWriteQueue(senderReturning(retryableFailure()), createMemoryStorage())
      await queue.enqueue({ kind: 'registration.submit', payload: {} })

      for (let attempt = 0; attempt < WRITE_QUEUE_MAX_ATTEMPTS; attempt += 1) {
        await queue.flush()
        const delay = RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)] ?? 0
        await vi.advanceTimersByTimeAsync(delay)
      }

      const report = await queue.flush()
      expect(report.remaining).toBe(1)
      expect(report.failed.some((entry) => entry.reason === 'Brak połączenia.')).toBe(true)
      expect(await queue.pendingCount()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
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

  // A-04 nie jest jeszcze w bazie: dziś `attempts` rośnie dla `network`,
  // więc test oczekujący braku inkrementacji musi pozostać pominięty.
  it.skip('błąd network nie zwiększa attempts (A-04)', async () => {
    const storage = createMemoryStorage()
    const queue = createWriteQueue(senderReturning(retryableFailure()), storage)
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
})

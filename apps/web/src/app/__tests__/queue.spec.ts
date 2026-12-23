import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createMemoryStorage, createWriteQueue, type QueuedWrite } from '@ordynariat/api-client'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  session: { userId: 'u-demo' as string | null },
}))

vi.mock('@/stores/session', () => ({
  sessionClient: mocks,
  useSessionStore: () => mocks.session,
}))

import { sendQueuedWrite } from '@/app/queue'

const write = (kind: QueuedWrite['kind'], payload: unknown): QueuedWrite => ({
  id: 'q1',
  kind,
  payload,
  ownerId: 'u-demo',
  idempotencyKey: 'idem-1',
  createdAt: '2026-12-15T00:00:00.000Z',
  attempts: 0,
  lastError: null,
  state: 'queued',
  nextAttemptAt: null,
})

describe('kolejka zapisów czatu', () => {
  beforeEach(() => {
    mocks.list.mockReset()
    mocks.create.mockReset()
    mocks.update.mockReset()
    mocks.remove.mockReset()
    mocks.session.userId = 'u-demo'
  })

  it('reakcja z kolejki już zapisana na serwerze nie jest tworzona ponownie (brak 400 unique)', async () => {
    mocks.list.mockResolvedValue({ items: [{ id: 'r1' }] })
    const res = await sendQueuedWrite(write('chat.reaction.toggle', { message: 'm1', emoji: '👍' }) as never)
    expect(res.ok).toBe(true)
    expect(mocks.list).toHaveBeenCalledWith('chat_reactions', {
      query: { filter: 'message = "m1" && user = "u-demo" && emoji = "👍"', perPage: '1' },
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('reakcja z kolejki bez kopii na serwerze jest tworzona z nagłówkiem idempotencji', async () => {
    mocks.list.mockResolvedValue({ items: [] })
    mocks.create.mockResolvedValue({ id: 'r2' })
    const res = await sendQueuedWrite(write('chat.reaction.toggle', { message: 'm1', emoji: '👍' }) as never)
    expect(res.ok).toBe(true)
    expect(mocks.create).toHaveBeenCalledWith(
      'chat_reactions',
      { message: 'm1', user: 'u-demo', emoji: '👍' },
      { headers: { 'X-Idempotency-Key': 'idem-1' } },
    )
  })

  it('głos z kolejki już zapisany na serwerze nie jest tworzony ponownie (jeden głos na ankietę)', async () => {
    mocks.list.mockResolvedValue({ items: [{ id: 'v1' }] })
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1' }))
    expect(res.ok).toBe(true)
    expect(mocks.list).toHaveBeenCalledWith('chat_poll_votes', {
      query: { filter: 'poll = "p1" && user = "u-demo" && option_id = "o1"', perPage: '1' },
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('głos z kolejki bez kopii na serwerze jest tworzony z nagłówkiem idempotencji', async () => {
    mocks.list.mockResolvedValue({ items: [] })
    mocks.create.mockResolvedValue({ id: 'v2' })
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1' }))
    expect(res.ok).toBe(true)
    expect(mocks.create).toHaveBeenCalledWith(
      'chat_poll_votes',
      { poll: 'p1', option_id: 'o1', user: 'u-demo' },
      { headers: { 'X-Idempotency-Key': 'idem-1' } },
    )
  })

  it('błąd sieci przy sprawdzaniu głosu jest ponawialny i niczego nie tworzy', async () => {
    mocks.list.mockRejectedValue(new ApiError('Brak połączenia.', 0, 'network', 0, '', '', true))
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1' }))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.retryable).toBe(true)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('409 z hooka idempotencji czeka na ponowienie, a nie kończy wpisu jako sukces', async () => {
    // Pierwsze żądanie z tym kluczem może jeszcze trwać (wiersz klucza bez record_id):
    // sukces usuwałby wpis z kolejki, zanim wiadomo, czy rekord powstał.
    mocks.create.mockRejectedValue(new ApiError('Rekord zmienił się na innym urządzeniu.', 409))
    const res = await sendQueuedWrite({
      id: 'q2',
      kind: 'chat.message.send',
      payload: { room: 'r1' },
      ownerId: 'u-demo',
      idempotencyKey: 'idem-2',
      createdAt: '2026-12-15T00:00:00.000Z',
      attempts: 0,
      lastError: null,
      state: 'queued',
      nextAttemptAt: null,
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.retryable).toBe(true)
      // Jeden tekst prawdziwy zarówno w trakcie, jak i po ostatniej próbie (N1).
      expect(res.error.message).toBe('Nie wiadomo jeszcze, czy zapis dotarł na serwer.')
    }
  })

  it('cofnięcie głosu kasuje wszystkie własne wiersze dla opcji, nie tworzy nowego', async () => {
    mocks.list.mockResolvedValue({ items: [{ id: 'v1' }, { id: 'v2' }] })
    mocks.remove.mockResolvedValue(undefined)
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1', undo: true }))
    expect(res.ok).toBe(true)
    expect(mocks.list).toHaveBeenCalledWith('chat_poll_votes', {
      query: { filter: 'poll = "p1" && user = "u-demo" && option_id = "o1"', perPage: '500' },
    })
    expect(mocks.remove).toHaveBeenCalledWith('chat_poll_votes', 'v1')
    expect(mocks.remove).toHaveBeenCalledWith('chat_poll_votes', 'v2')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('cofnięcie reakcji kasuje wszystkie własne wiersze dla emoji', async () => {
    mocks.list.mockResolvedValue({ items: [{ id: 'r1' }, { id: 'r2' }] })
    mocks.remove.mockResolvedValue(undefined)
    const res = await sendQueuedWrite(
      write('chat.reaction.toggle', { message: 'm1', emoji: '👍', undo: true }),
    )
    expect(res.ok).toBe(true)
    expect(mocks.list).toHaveBeenCalledWith('chat_reactions', {
      query: { filter: 'message = "m1" && user = "u-demo" && emoji = "👍"', perPage: '500' },
    })
    expect(mocks.remove).toHaveBeenCalledTimes(2)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('cofnięcie bez własnych wierszy kończy się sukcesem', async () => {
    mocks.list.mockResolvedValue({ items: [] })
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1', undo: true }))
    expect(res.ok).toBe(true)
    expect(mocks.remove).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('404 przy kasowaniu cofnięcia znaczy, że wiersza już nie ma - sukces', async () => {
    mocks.list.mockResolvedValue({ items: [{ id: 'v1' }, { id: 'v2' }] })
    mocks.remove
      .mockRejectedValueOnce(new ApiError('Nie znaleziono żądanego rekordu.', 404))
      .mockResolvedValueOnce(undefined)
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1', undo: true }))
    expect(res.ok).toBe(true)
    expect(mocks.remove).toHaveBeenCalledTimes(2)
  })

  it('stary wpis bez pola undo nadal oddaje głos', async () => {
    mocks.list.mockResolvedValue({ items: [] })
    mocks.create.mockResolvedValue({ id: 'v3' })
    const res = await sendQueuedWrite(write('chat.poll.vote', { poll: 'p1', optionId: 'o1' }))
    expect(res.ok).toBe(true)
    expect(mocks.remove).not.toHaveBeenCalled()
    expect(mocks.create).toHaveBeenCalled()
  })

  it('cofnięcie wysłane z kolejki zostawia zero własnych głosów', async () => {
    const rows = [{ id: 'v1' }]
    mocks.list.mockImplementation(async () => ({ items: rows.map((row) => ({ ...row })) }))
    mocks.remove.mockImplementation(async (_collection: string, id: string) => {
      const index = rows.findIndex((row) => row.id === id)
      if (index >= 0) rows.splice(index, 1)
    })
    const queue = createWriteQueue(sendQueuedWrite, createMemoryStorage())
    await queue.enqueue({
      kind: 'chat.poll.vote',
      payload: { poll: 'p1', optionId: 'o1', undo: true },
      ownerId: 'u-demo',
    })

    await queue.flush()

    expect(rows).toHaveLength(0)
  })

  it('głos w ankiecie jednokrotnego wyboru zostaje failed z tekstem serwera', async () => {
    // Reguła serwera bez zmian: drugi głos dostaje 400, a kolejka pokazuje jego tekst.
    mocks.list.mockResolvedValue({ items: [] })
    mocks.create.mockRejectedValue(
      new ApiError(
        'Niektóre dane są nieprawidłowe.',
        400,
        'validation',
        0,
        '',
        'Możesz oddać tylko jeden głos.',
      ),
    )
    const queue = createWriteQueue(sendQueuedWrite, createMemoryStorage())
    await queue.enqueue({
      kind: 'chat.poll.vote',
      payload: { poll: 'p1', optionId: 'o2' },
      ownerId: 'u-demo',
    })

    const report = await queue.flush()

    const [entry] = await queue.list()
    expect(entry?.state).toBe('failed')
    expect(entry?.lastError).toBe('Możesz oddać tylko jeden głos.')
    expect(report.failed[0]?.reason).toBe('Możesz oddać tylko jeden głos.')
  })

  it('#768: wpis innego konta nie wychodzi nawet bez podanego właściciela i czeka w kolejce', async () => {
    mocks.create.mockResolvedValue({ id: 'm1' })
    const queue = createWriteQueue(sendQueuedWrite, createMemoryStorage())
    const send = (body: string, ownerId: string) =>
      queue.enqueue({
        kind: 'chat.message.send',
        payload: { room: 'r1', author: ownerId, body, type: 'text' },
        ownerId,
      })
    await send('od poprzedniej osoby', 'u-inny')
    await send('moja', 'u-demo')

    const report = await queue.flush()

    expect(report.sent).toBe(1)
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ body: 'moja' })
    expect(await queue.list()).toMatchObject([{ ownerId: 'u-inny', state: 'queued', attempts: 0 }])

    // Po ponownym zalogowaniu tamtej osoby wpis wychodzi z jej konta.
    mocks.session.userId = 'u-inny'
    expect((await queue.flush('u-inny')).sent).toBe(1)
    expect(await queue.list()).toEqual([])
  })

  it('#768: po wylogowaniu wpis konta czeka, a gość niczego nie wysyła', async () => {
    mocks.session.userId = null
    const res = await sendQueuedWrite(write('chat.reaction.toggle', { message: 'm1', emoji: 'x' }))
    expect(res).toMatchObject({ ok: false, error: { kind: 'unauthorized' } })
    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('#768: automatyczne ponowienie własnego wpisu działa mimo cudzych wpisów w kolejce', async () => {
    vi.useFakeTimers()
    try {
      const queue = createWriteQueue(sendQueuedWrite, createMemoryStorage())
      const payload = { room: 'r1', author: 'x', body: 'a', type: 'text' }
      await queue.enqueue({ kind: 'chat.message.send', payload, ownerId: 'u-inny' })
      await queue.enqueue({ kind: 'chat.message.send', payload, ownerId: 'u-demo' })
      mocks.create
        .mockRejectedValueOnce(new ApiError('Brak sieci', 0, 'network', 0, '', '', true))
        .mockResolvedValue({ id: 'm1' })

      await queue.flush()
      expect(await queue.pendingCount()).toBe(2)
      await vi.advanceTimersByTimeAsync(3000)

      expect(await queue.list()).toMatchObject([{ ownerId: 'u-inny' }])
    } finally {
      vi.useRealTimers()
    }
  })
})

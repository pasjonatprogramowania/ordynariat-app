import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type QueuedWrite } from '@ordynariat/api-client'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}))

vi.mock('@/stores/session', () => ({
  sessionClient: mocks,
  useSessionStore: () => ({ userId: 'u-demo' }),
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
})

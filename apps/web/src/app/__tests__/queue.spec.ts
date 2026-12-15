import { beforeEach, describe, expect, it, vi } from 'vitest'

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

const write = (kind: string, payload: unknown) => ({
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
})

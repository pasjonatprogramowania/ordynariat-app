/** Klucz idempotencji w repozytoriach czatu (#756): pierwszy zapis niesie ten sam klucz co kolejka. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PocketBaseClient } from '../../client.js'
import { ChatMessagesRepository, ChatPollsRepository } from '../chatRepo.js'

const MESSAGE_RECORD = {
  id: 'm1',
  room: 'r1',
  author: 'u1',
  author_name: 'Jan',
  body: '',
  ciphertext: 'c1',
  iv: 'iv1',
  key_version: 1,
  type: 'text',
  pilgrimage: 'p1',
  group: '',
  mentions: [],
  dm_participants: [],
  attachments: [],
  link_urls: [],
  created: '2026-08-15 10:00:00.000Z',
}

/** Podstawia `fetch` i zwraca kolejne opcje żądań, żeby test mógł zajrzeć w nagłówki. */
const stubFetch = (body: unknown): RequestInit[] => {
  const calls: RequestInit[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit = {}) => {
    calls.push(init)
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return calls
}

const POLL_RECORD = {
  id: 'p1',
  room: 'r1',
  author: 'u1',
  question: 'Kiedy zbiórka?',
  options: [{ id: 'o1', label: 'Rano' }],
  multi: false,
  created: '2026-08-15 10:00:00.000Z',
}

const idempotencyHeader = (init: RequestInit | undefined): string | null =>
  new Headers(init?.headers).get('X-Idempotency-Key')

describe('klucz idempotencji w repozytoriach czatu', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sendText wysyła podany klucz w nagłówku X-Idempotency-Key', async () => {
    const calls = stubFetch(MESSAGE_RECORD)
    const repo = new ChatMessagesRepository(new PocketBaseClient('http://pb.test'))

    const res = await repo.sendText({
      room: 'r1',
      pilgrimage: 'p1',
      cipher: { ciphertext: 'c1', iv: 'iv1', keyVersion: 1 },
      idempotencyKey: 'key-1',
    })

    expect(res.ok).toBe(true)
    expect(idempotencyHeader(calls[0])).toBe('key-1')
  })

  it('sendText bez klucza nie dodaje nagłówka', async () => {
    const calls = stubFetch(MESSAGE_RECORD)
    const repo = new ChatMessagesRepository(new PocketBaseClient('http://pb.test'))

    const res = await repo.sendText({
      room: 'r1',
      pilgrimage: 'p1',
      cipher: { ciphertext: 'c1', iv: 'iv1', keyVersion: 1 },
    })

    expect(res.ok).toBe(true)
    expect(idempotencyHeader(calls[0])).toBeNull()
  })

  it('vote wysyła podany klucz w nagłówku X-Idempotency-Key', async () => {
    const calls = stubFetch({ id: 'v1' })
    const repo = new ChatPollsRepository(new PocketBaseClient('http://pb.test'))

    const res = await repo.vote('p1', 'o1', 'u1', 'key-2')

    expect(res.ok).toBe(true)
    expect(idempotencyHeader(calls[0])).toBe('key-2')
  })

  it('sendPollMessage wysyła podany klucz w nagłówku X-Idempotency-Key', async () => {
    const calls = stubFetch(MESSAGE_RECORD)
    const repo = new ChatMessagesRepository(new PocketBaseClient('http://pb.test'))

    const res = await repo.sendPollMessage({
      room: 'r1',
      body: 'Kiedy zbiórka?',
      pollId: 'p1',
      pilgrimage: 'p1',
      idempotencyKey: 'key-3',
    })

    expect(res.ok).toBe(true)
    expect(idempotencyHeader(calls[0])).toBe('key-3')
  })

  it('create ankiety wysyła podany klucz w nagłówku X-Idempotency-Key', async () => {
    const calls = stubFetch(POLL_RECORD)
    const repo = new ChatPollsRepository(new PocketBaseClient('http://pb.test'))

    const res = await repo.create({
      room: 'r1',
      question: 'Kiedy zbiórka?',
      options: [{ id: 'o1', label: 'Rano' }],
      idempotencyKey: 'key-4',
    })

    expect(res.ok).toBe(true)
    expect(idempotencyHeader(calls[0])).toBe('key-4')
  })
})

import { describe, expect, it } from 'vitest'
import { mergeCaughtUp } from './mergeCaughtUp.js'

interface TestMessage {
  id: string
  created?: string
  deletedAt?: string
  body?: string
  _state?: 'sending' | 'sent' | 'queued' | 'failed'
}

const isLocalCopy = (m: TestMessage): boolean =>
  m._state === 'sending' || m._state === 'queued' || m._state === 'failed'

const msg = (id: string, created: string, extra: Partial<TestMessage> = {}): TestMessage => ({
  id,
  created,
  body: id,
  ...extra,
})

const none = new Set<string>()

describe('mergeCaughtUp', () => {
  it('sortuje wiadomości serwera po created, potem id, a kopie lokalne trzyma na końcu', () => {
    const merged = mergeCaughtUp({
      current: [msg('b', '2026-08-15T10:00:00Z'), msg('tmp', '2026-08-15T09:00:00Z', { _state: 'queued' })],
      fetched: [msg('c', '2026-08-15T10:00:00Z'), msg('a', '2026-08-15T11:00:00Z')],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged.map((m) => m.id)).toEqual(['b', 'c', 'a', 'tmp'])
  })

  it('nie nadpisuje wiadomości zmienionej przez realtime po starcie dociągu', () => {
    const live = msg('m1', '2026-08-15T10:00:00Z', { body: 'po zmianie' })
    const merged = mergeCaughtUp({
      current: [live],
      fetched: [msg('m1', '2026-08-15T10:00:00Z', { body: 'ze strony' })],
      isLocalCopy,
      changedDuringCatchUp: new Set(['m1']),
    })
    expect(merged[0]).toBe(live)
  })

  it('nie przywraca wiadomości usuniętej w trakcie dociągu', () => {
    const merged = mergeCaughtUp({
      current: [],
      fetched: [msg('m1', '2026-08-15T10:00:00Z')],
      isLocalCopy,
      changedDuringCatchUp: new Set(['m1']),
    })
    expect(merged).toEqual([])
  })

  it('nie usuwa nagrobka', () => {
    const tombstone = msg('m1', '2026-08-15T10:00:00Z', {
      deletedAt: '2026-08-15T11:00:00Z',
      body: '',
    })
    const merged = mergeCaughtUp({
      current: [tombstone],
      fetched: [msg('m1', '2026-08-15T10:00:00Z', { body: 'treść' })],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged[0]).toBe(tombstone)
    expect(merged[0]?.deletedAt).toBe('2026-08-15T11:00:00Z')
  })

  it('zwraca tę samą tablicę, gdy nic się nie zmieniło', () => {
    const current = [msg('m1', '2026-08-15T10:00:00Z'), msg('m2', '2026-08-15T11:00:00Z')]
    const merged = mergeCaughtUp({
      current,
      fetched: [msg('m1', '2026-08-15T10:00:00Z'), msg('m2', '2026-08-15T11:00:00Z')],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged).toBe(current)
  })

  it('podmienia wiadomość serwera nowszą wersją', () => {
    const merged = mergeCaughtUp({
      current: [msg('m1', '2026-08-15T10:00:00Z', { body: 'stara' })],
      fetched: [msg('m1', '2026-08-15T10:00:00Z', { body: 'nowa' })],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged[0]?.body).toBe('nowa')
  })
})

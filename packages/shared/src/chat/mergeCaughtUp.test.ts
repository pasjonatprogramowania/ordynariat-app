import { describe, expect, it } from 'vitest'
import { mergeCaughtUp } from './mergeCaughtUp.js'

interface TestMessage {
  id: string
  created?: string
  deletedAt?: string
  body?: string
  author?: string
  ciphertext?: string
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

  // #715: kopia offline (tmp_) i jej wiersz serwera to ta sama wiadomość - jak w live handlerze.
  it('zużywa kopię tmp_ o tym samym autorze i szyfrogramie zamiast trzymać duplikat', () => {
    const local = msg('tmp_1', '2026-08-15T10:00:00Z', {
      author: 'u1',
      ciphertext: 'enc:raz',
      body: '',
      _state: 'queued',
    })
    const merged = mergeCaughtUp({
      current: [local],
      fetched: [msg('s1', '2026-08-15T10:00:00Z', { author: 'u1', ciphertext: 'enc:raz' })],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged.map((m) => m.id)).toEqual(['s1'])
  })

  it('dopasowuje jawną treść, gdy wiersz nie ma szyfrogramu', () => {
    const local = msg('tmp_1', '2026-08-15T10:00:00Z', {
      author: 'u1',
      body: 'zwykła',
      _state: 'sending',
    })
    const merged = mergeCaughtUp({
      current: [local],
      fetched: [msg('s1', '2026-08-15T10:00:00Z', { author: 'u1', body: 'zwykła' })],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged.map((m) => m.id)).toEqual(['s1'])
  })

  it('inny autor nie zużywa kopii, a jedna kopia znika najwyżej raz', () => {
    const mine = msg('tmp_1', '2026-08-15T10:00:00Z', {
      author: 'u1',
      ciphertext: 'enc:raz',
      _state: 'queued',
    })
    const merged = mergeCaughtUp({
      current: [mine],
      fetched: [
        msg('s1', '2026-08-15T10:00:00Z', { author: 'u2', ciphertext: 'enc:raz' }),
        msg('s2', '2026-08-15T10:00:00Z', { author: 'u1', ciphertext: 'enc:raz' }),
        msg('s3', '2026-08-15T10:00:00Z', { author: 'u1', ciphertext: 'enc:raz' }),
      ],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged.map((m) => m.id)).toEqual(['s1', 's2', 's3'])
  })
})

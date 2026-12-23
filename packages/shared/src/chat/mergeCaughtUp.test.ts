import { describe, expect, it } from 'vitest'
import { mergeCaughtUp } from './mergeCaughtUp.js'

interface TestMessage {
  id: string
  created?: string
  deletedAt?: string
  body?: string
  author?: string
  ciphertext?: string
  encryptedFiles?: unknown[]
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

  // #755: stary jawny wiersz serwera (sprzed szyfrowania) o tej samej treści nie potwierdza zaszyfrowanej kopii.
  it('jawny wiersz o tej samej treści nie zużywa kopii z szyfrogramem', () => {
    const local = msg('tmp_1', '2026-08-15T10:00:00Z', {
      author: 'u1',
      ciphertext: 'enc:amen',
      body: 'Amen',
      _state: 'queued',
    })
    const merged = mergeCaughtUp({
      current: [local],
      fetched: [msg('s1', '2026-08-15T10:00:00Z', { author: 'u1', body: 'Amen' })],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged.map((m) => m.id)).toEqual(['s1', 'tmp_1'])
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

  // #757: przeładowanie pokoju zostawia tylko wiersze wskazane przez keepCurrent.
  it('keepCurrent usuwa wiersz bez potwierdzenia na stronie, a wiersz ze strony zostaje', () => {
    const merged = mergeCaughtUp({
      current: [
        msg('m1', '2026-08-15T10:00:00Z', { body: 'stara' }),
        msg('m2', '2026-08-15T11:00:00Z'),
        msg('m3', '2026-08-15T09:00:00Z'),
      ],
      fetched: [msg('m1', '2026-08-15T10:00:00Z', { body: 'nowa' })],
      isLocalCopy,
      changedDuringCatchUp: new Set(['m2']),
      keepCurrent: (m) => m.id === 'm2',
    })
    expect(merged.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(merged[0]?.body).toBe('nowa')
  })

  it('keepCurrent nie usuwa kopii lokalnej', () => {
    const local = msg('tmp_1', '2026-08-15T12:00:00Z', { _state: 'queued' })
    const merged = mergeCaughtUp({
      current: [local],
      fetched: [],
      isLocalCopy,
      changedDuringCatchUp: none,
      keepCurrent: () => false,
    })
    expect(merged).toEqual([local])
  })

  // #757: wiersz live, którego nie udało się odszyfrować, ustępuje czytelnej wersji ze strony.
  it('czytelna wersja ze strony zastępuje nieodszyfrowany wiersz zmieniony przez realtime', () => {
    const undecrypted = msg('m1', '2026-08-15T10:00:00Z', {
      author: 'u2',
      body: '',
      ciphertext: 'enc:tajne',
    })
    const merged = mergeCaughtUp({
      current: [undecrypted],
      fetched: [msg('m1', '2026-08-15T10:00:00Z', { author: 'u2', body: 'tajne' })],
      isLocalCopy,
      changedDuringCatchUp: new Set(['m1']),
    })
    expect(merged[0]?.body).toBe('tajne')
  })

  // #757: zdjęcie bez podpisu ma puste body także po odszyfrowaniu - klucz pliku siedzi w kopercie.
  // Nieodszyfrowany wiersz live (bez plików) musi ustąpić czytelnej wersji ze strony.
  it('nieodszyfrowany wiersz pliku live ustępuje stronie z odszyfrowanym plikiem', () => {
    const liveFile = msg('m1', '2026-08-15T10:00:00Z', {
      author: 'u2',
      body: '',
      ciphertext: 'file:m1',
    })
    const pageFile = msg('m1', '2026-08-15T10:00:00Z', {
      author: 'u2',
      body: '',
      ciphertext: 'file:m1',
      encryptedFiles: [{ id: 'f0' }],
    })
    const merged = mergeCaughtUp({
      current: [liveFile],
      fetched: [pageFile],
      isLocalCopy,
      changedDuringCatchUp: new Set(['m1']),
    })
    expect(merged[0]?.encryptedFiles).toHaveLength(1)
  })

  // #755: wiersz już na liście nie zużywa kopii - pasująca kopia może być następną wysyłką.
  // Wersja na stronie różni się od bieżącej, więc scalanie dochodzi do sprawdzenia „czy wiersz jest nowy".
  it('wiersz serwera już na liście nie zużywa kopii, która czeka na własne potwierdzenie', () => {
    const current = [
      msg('s1', '2026-08-15T10:00:00Z', { author: 'u1', ciphertext: 'enc:raz', body: '' }),
      msg('tmp_2', '2026-08-15T10:05:00Z', { author: 'u1', ciphertext: 'enc:raz', _state: 'queued' }),
    ]
    const merged = mergeCaughtUp({
      current,
      fetched: [msg('s1', '2026-08-15T10:00:00Z', { author: 'u1', ciphertext: 'enc:raz', body: 'raz' })],
      isLocalCopy,
      changedDuringCatchUp: none,
    })
    expect(merged.map((m) => m.id)).toEqual(['s1', 'tmp_2'])
    expect(merged[0]?.body).toBe('raz')
  })
})

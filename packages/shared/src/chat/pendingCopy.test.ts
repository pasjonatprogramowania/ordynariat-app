import { describe, expect, it } from 'vitest'
import { samePendingCopy, takePendingCopy } from './pendingCopy.js'

interface TestMessage {
  id: string
  author?: string
  body?: string
  ciphertext?: string
  type?: string
}

const msg = (id: string, extra: Partial<TestMessage> = {}): TestMessage => ({ id, ...extra })

/** #755: kopia lokalna wysyłki - autor, treść jawna i szyfrogram, jak po zaszyfrowaniu w web. */
const copyOf = (id: string, text: string): TestMessage =>
  msg(id, { author: 'u1', body: text, ciphertext: `enc:${text}` })

/** #755: wiersz serwera tej samej wysyłki - bez treści jawnej, z tym samym szyfrogramem. */
const rowOf = (id: string, text: string, author = 'u1'): TestMessage =>
  msg(id, { author, body: '', ciphertext: `enc:${text}` })

describe('samePendingCopy', () => {
  it('rozpoznaje kopię po autorze i szyfrogramie, nawet gdy wiersz serwera nie ma treści jawnej', () => {
    expect(samePendingCopy(copyOf('tmp_1', 'raz'), rowOf('s1', 'raz'))).toBe(true)
  })

  it('zaszyfrowany wiersz dopasowuje po szyfrogramie, nie po treści: inny szyfrogram to inna wiadomość', () => {
    const otherEncryption = msg('s1', { author: 'u1', body: 'raz', ciphertext: 'enc:inny' })
    expect(samePendingCopy(copyOf('tmp_1', 'raz'), otherEncryption)).toBe(false)
  })

  it('kopia z szyfrogramem nie pasuje do jawnego wiersza o tej samej treści (i odwrotnie)', () => {
    // Stary wiersz sprzed szyfrowania: ta sama treść jawna, ale bez szyfrogramu.
    expect(samePendingCopy(copyOf('tmp_1', 'Amen'), msg('s1', { author: 'u1', body: 'Amen' }))).toBe(false)
    expect(samePendingCopy(msg('tmp_2', { author: 'u1', body: 'Amen' }), rowOf('s2', 'Amen'))).toBe(false)
  })

  it('wiersz bez szyfrogramu dopasowuje jawną treść tego samego autora', () => {
    const local = msg('tmp_1', { author: 'u1', body: 'zwykła' })
    expect(samePendingCopy(local, msg('s1', { author: 'u1', body: 'zwykła' }))).toBe(true)
    expect(samePendingCopy(local, msg('s2', { author: 'u2', body: 'zwykła' }))).toBe(false)
  })

  it('tekst jeszcze bez szyfrogramu nie znika przez własną ankietę o tej samej treści (#763)', () => {
    const local = msg('tmp_1', { author: 'u1', body: 'Kto jedzie?', type: 'text' })
    const poll = msg('s1', { author: 'u1', body: 'Kto jedzie?', type: 'poll' })
    expect(samePendingCopy(local, poll)).toBe(false)
  })

  it('inny autor nie potwierdza kopii, nawet przy tym samym szyfrogramie', () => {
    expect(samePendingCopy(copyOf('tmp_1', 'raz'), rowOf('s1', 'raz', 'u2'))).toBe(false)
  })

  it('kopia bez autora ani wiersz bez treści nie dopasowują', () => {
    const noAuthor = msg('tmp_1', { body: 'zwykła' })
    expect(samePendingCopy(noAuthor, msg('s1', { body: 'zwykła' }))).toBe(false)
    const emptyBody = msg('tmp_2', { author: 'u1', body: '' })
    expect(samePendingCopy(emptyBody, msg('s2', { author: 'u1', body: '' }))).toBe(false)
  })
})

describe('takePendingCopy', () => {
  it('zwraca pierwszą pasującą kopię i zapamiętuje jej identyfikator jako zużyty', () => {
    const consumed = new Set<string>()
    const copies = [copyOf('tmp_1', 'Hej'), copyOf('tmp_2', 'Hej')]
    expect(takePendingCopy(copies, rowOf('s1', 'Hej'), consumed)?.id).toBe('tmp_1')
    expect([...consumed]).toEqual(['tmp_1'])
  })

  it('jedna kopia znika najwyżej raz: druga wysyłka tej samej treści czeka na własne potwierdzenie', () => {
    const consumed = new Set<string>()
    const copies = [copyOf('tmp_1', 'Hej'), copyOf('tmp_2', 'Hej')]
    expect(takePendingCopy(copies, rowOf('s1', 'Hej'), consumed)?.id).toBe('tmp_1')
    expect(takePendingCopy(copies, rowOf('s2', 'Hej'), consumed)?.id).toBe('tmp_2')
    expect(takePendingCopy(copies, rowOf('s3', 'Hej'), consumed)).toBeUndefined()
  })

  it('nie zużywa żadnej kopii, gdy wiersz nie pasuje', () => {
    const consumed = new Set<string>()
    expect(takePendingCopy([copyOf('tmp_1', 'Hej')], rowOf('s1', 'Hej', 'u2'), consumed)).toBeUndefined()
    expect(consumed.size).toBe(0)
  })
})

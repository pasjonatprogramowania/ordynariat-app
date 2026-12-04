import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@ordynariat/shared'
import { decryptMessages, toCacheForm } from './messageCrypto.js'

const base = (o: Partial<ChatMessage>): ChatMessage => ({
  id: 'm',
  room: 'r',
  author: 'a',
  authorName: 'A',
  body: '',
  keyVersion: 1,
  type: 'text',
  attachments: [],
  linkUrls: [],
  dmParticipants: [],
  mentions: [],
  pilgrimage: 'p',
  ...o,
})

const fake = {
  decrypt: async (_r: string, m: { body?: string; ciphertext?: string }) => `plain:${m.ciphertext}`,
}

describe('messageCrypto', () => {
  it('odszyfrowuje zaszyfrowane, zostawia jawne i systemowe', async () => {
    const res = await decryptMessages(fake, 'r', [
      base({ id: '1', ciphertext: 'c1', iv: 'i' }),
      base({ id: '2', body: 'jawna', keyVersion: 0 }),
    ])
    expect(res.map((m) => m.body)).toEqual(['plain:c1', 'jawna'])
  })

  it('brak klucza: body zostaje puste (UI pokaże blokadę), reszta listy działa', async () => {
    const failing = {
      decrypt: async () => {
        throw new Error('no_key')
      },
    }
    const res = await decryptMessages(failing, 'r', [
      base({ id: '1', ciphertext: 'c1', iv: 'i' }),
      base({ id: '2', body: 'x', keyVersion: 0 }),
    ])
    expect(res[0]!.body).toBe('')
    expect(res[1]!.body).toBe('x')
  })

  it('uzupełnia podgląd cytatu lokalnie z odszyfrowanego rodzica', async () => {
    const res = await decryptMessages(fake, 'r', [
      base({ id: 'p', ciphertext: 'cp', iv: 'i' }),
      base({ id: 'c', ciphertext: 'cc', iv: 'i', replyTo: 'p' }),
    ])
    expect(res[1]!.replyPreview).toBe('plain:cp')
  })

  it('cache: zaszyfrowana wiadomość nie zachowuje jawnego tekstu', () => {
    expect(toCacheForm(base({ ciphertext: 'c', iv: 'i', body: 'TEST-E2E-123' })).body).toBe('')
    expect(toCacheForm(base({ body: 'jawna', keyVersion: 0 })).body).toBe('jawna')
  })

  it('cache: cytat zaszyfrowanej wiadomości nie zachowuje jawnego podglądu rodzica', () => {
    const cached = toCacheForm(
      base({
        ciphertext: 'c',
        iv: 'i',
        body: 'TEST-E2E-BODY',
        replyTo: 'p',
        replyPreview: 'TEST-E2E-QUOTED',
      }),
    )
    expect(cached.replyTo).toBe('p')
    // Jawny tekst nie może wystąpić w żadnym polu — skan całego zserializowanego rekordu.
    expect(JSON.stringify(cached)).not.toContain('TEST-E2E')
  })

  it('cache: stary cytat sprzed szyfrowania zachowuje podgląd (nie ma szyfrogramu)', () => {
    const old = base({ body: 'jawna', keyVersion: 0, replyTo: 'p', replyPreview: 'dawny cytat' })
    expect(toCacheForm(old).replyPreview).toBe('dawny cytat')
  })
})

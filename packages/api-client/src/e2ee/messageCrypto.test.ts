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
  decryptContent: async (_r: string, m: { body?: string; ciphertext?: string }) => ({
    text: `plain:${m.ciphertext}`,
    files: [],
  }),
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
      decryptContent: async () => {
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

  it('cache: załącznik bez podpisu (bez szyfrogramu) cytujący zaszyfrowanego rodzica nie zapisuje podglądu', async () => {
    const plain = await decryptMessages(fake, 'r', [
      base({ id: 'p', ciphertext: 'TEST-E2E-PARENT', iv: 'i' }),
      base({ id: 'c', type: 'image', keyVersion: 0, replyTo: 'p' }),
    ])
    expect(plain[1]!.replyPreview).toContain('TEST-E2E-PARENT') // UI widzi cytat
    // Pełny stan cache po serializacji nie zawiera jawnego tekstu rodzica.
    expect(JSON.stringify(plain.map(toCacheForm))).not.toContain('plain:TEST-E2E')
  })

  it('cache: cytat starej (jawnej) wiadomości odtwarza się po odczycie z cache', async () => {
    const cached = [
      base({ id: 'p', body: 'dawny tekst', keyVersion: 0 }),
      base({ id: 'c', body: 'odpowiedź', keyVersion: 0, replyTo: 'p', replyPreview: 'dawny tekst' }),
    ].map(toCacheForm)
    const restored = await decryptMessages(fake, 'r', cached)
    expect(restored[1]!.replyPreview).toBe('dawny tekst')
  })

  describe('załączniki zaszyfrowane (ADR-0062)', () => {
    const fileMeta = {
      id: 'file0',
      name: 'plan.pdf',
      type: 'application/pdf',
      size: 10,
      key: 'KLUCZ-PLIKU-TEST',
      nonce: 'bm9uY2U=',
    }
    const withFiles = {
      decryptContent: async () => ({ text: 'podpis', files: [fileMeta] }),
    }

    it('przekazuje metadane i klucze plików z koperty', async () => {
      const [m] = await decryptMessages(withFiles, 'r', [
        base({ ciphertext: 'c', iv: 'i', attachments: ['file0_x.bin'] }),
      ])
      expect(m!.body).toBe('podpis')
      expect(m!.encryptedFiles).toEqual([fileMeta])
    })

    it('cache nie zawiera kluczy plików ani nazw (tylko szyfrogram koperty)', async () => {
      const plain = await decryptMessages(withFiles, 'r', [base({ ciphertext: 'c', iv: 'i' })])
      const cached = JSON.stringify(plain.map(toCacheForm))
      expect(cached).not.toContain('KLUCZ-PLIKU-TEST')
      expect(cached).not.toContain('plan.pdf')
    })
  })
})

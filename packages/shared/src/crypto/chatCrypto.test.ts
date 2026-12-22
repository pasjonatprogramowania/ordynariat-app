import { createCipheriv, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  ChatCryptoError,
  createPrfRecoveryBlob,
  createRecoveryBlob,
  decryptMessage,
  decryptMessageContent,
  encryptMessage,
  generateIdentity,
  generatePassphrase,
  generateRoomKey,
  restoreIdentity,
  restoreIdentityFromPrf,
  toNonExtractable,
  unwrapPairingPayload,
  unwrapRoomKey,
  wrapPairingPayload,
  wrapRoomKey,
} from './chatCrypto.js'

const ctx = { room: 'room1', version: 1, author: 'userA' }
const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64')
const rand = (n: number): string =>
  Array.from({ length: n }, () => String.fromCodePoint(32 + Math.floor(Math.random() * 0x2fff))).join('')

describe('chatCrypto: wiadomości (AES-256-GCM)', () => {
  it('decrypt(encrypt(x)) == x dla losowych tekstów, w tym unicode i emoji', async () => {
    const key = await generateRoomKey()
    const samples = [
      '',
      'a',
      'Zażółć gęślą jaźń 🙏',
      'TEST-E2E-123',
      ...Array.from({ length: 30 }, () => rand(1 + Math.floor(Math.random() * 400))),
    ]
    for (const text of samples) {
      const enc = await encryptMessage(key, text, ctx)
      expect(await decryptMessage(key, enc, ctx)).toBe(text)
    }
  })

  it('szyfrogram nie zawiera jawnego tekstu, a iv jest unikalny przy tym samym tekście', async () => {
    const key = await generateRoomKey()
    const a = await encryptMessage(key, 'TEST-E2E-123', ctx)
    const b = await encryptMessage(key, 'TEST-E2E-123', ctx)
    expect(Buffer.from(a.ciphertext, 'base64').toString('utf8')).not.toContain('TEST-E2E-123')
    expect(a.ciphertext).not.toContain('TEST-E2E-123')
    expect(a.iv).not.toBe(b.iv)
    expect(a.ciphertext).not.toBe(b.ciphertext)
  })

  it('zły klucz pokoju -> ChatCryptoError(decrypt_failed)', async () => {
    const enc = await encryptMessage(await generateRoomKey(), 'sekret', ctx)
    await expect(decryptMessage(await generateRoomKey(), enc, ctx)).rejects.toMatchObject({
      name: 'ChatCryptoError',
      code: 'decrypt_failed',
    })
  })

  it('zmieniony szyfrogram (flip bitu) jest odrzucony przez uwierzytelnienie GCM', async () => {
    const key = await generateRoomKey()
    const enc = await encryptMessage(key, 'sekret', ctx)
    const raw = Buffer.from(enc.ciphertext, 'base64')
    raw[0] = raw[0]! ^ 1
    await expect(
      decryptMessage(key, { ...enc, ciphertext: raw.toString('base64') }, ctx),
    ).rejects.toBeInstanceOf(ChatCryptoError)
  })

  it.each([
    ['inny pokój', { ...ctx, room: 'room2' }],
    ['inna wersja klucza', { ...ctx, version: 2 }],
    ['inny autor', { ...ctx, author: 'userB' }],
  ])('AAD wiąże szyfrogram z kontekstem: %s', async (_name, other) => {
    const key = await generateRoomKey()
    const enc = await encryptMessage(key, 'sekret', ctx)
    await expect(decryptMessage(key, enc, other)).rejects.toBeInstanceOf(ChatCryptoError)
  })

  it('oracle: Node OpenSSL AES-256-GCM jest odszyfrowywany przez moduł (zgodność formatu)', async () => {
    const raw = randomBytes(32)
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', raw, iv)
    c.setAAD(Buffer.from(`ordynariat-chat-msg-v1|${ctx.room}|${ctx.version}|${ctx.author}`))
    const ct = Buffer.concat([
      c.update(JSON.stringify({ v: 1, t: 'cześć' }), 'utf8'),
      c.final(),
      c.getAuthTag(),
    ])
    expect(await decryptMessage(key, { ciphertext: ct.toString('base64'), iv: b64(iv) }, ctx)).toBe('cześć')
  })
})

describe('chatCrypto: opakowanie klucza pokoju (ECDH P-256 + HKDF + AES-GCM)', () => {
  it('unwrap(wrap(k)) odtwarza klucz pokoju, który odszyfrowuje wiadomości', async () => {
    const bob = await generateIdentity()
    const roomKey = await generateRoomKey()
    const wrapped = await wrapRoomKey(roomKey, bob.publicKey, { room: 'room1', version: 1 })
    const unwrapped = await unwrapRoomKey(wrapped, bob.privateKey, { room: 'room1', version: 1 })
    const enc = await encryptMessage(roomKey, 'hej Bob', ctx)
    expect(await decryptMessage(unwrapped, enc, ctx)).toBe('hej Bob')
  })

  it('opakowanie jest losowe (efemeryczny klucz) i nie zawiera surowego klucza', async () => {
    const bob = await generateIdentity()
    const roomKey = await generateRoomKey()
    const rawKey = Buffer.from(await crypto.subtle.exportKey('raw', roomKey))
    const a = await wrapRoomKey(roomKey, bob.publicKey, { room: 'room1', version: 1 })
    const b = await wrapRoomKey(roomKey, bob.publicKey, { room: 'room1', version: 1 })
    expect(a).not.toBe(b)
    expect(Buffer.from(a, 'base64').includes(rawKey)).toBe(false)
  })

  it('cudzy klucz prywatny nie rozpakuje klucza (admin/serwer bez klucza)', async () => {
    const bob = await generateIdentity()
    const eve = await generateIdentity()
    const wrapped = await wrapRoomKey(await generateRoomKey(), bob.publicKey, { room: 'room1', version: 1 })
    await expect(unwrapRoomKey(wrapped, eve.privateKey, { room: 'room1', version: 1 })).rejects.toMatchObject(
      {
        code: 'unwrap_failed',
      },
    )
  })

  it.each([
    ['inny pokój', { room: 'room2', version: 1 }],
    ['inna wersja', { room: 'room1', version: 2 }],
  ])('opakowanie z kontekstu nie przenosi się: %s', async (_n, other) => {
    const bob = await generateIdentity()
    const wrapped = await wrapRoomKey(await generateRoomKey(), bob.publicKey, { room: 'room1', version: 1 })
    await expect(unwrapRoomKey(wrapped, bob.privateKey, other)).rejects.toBeInstanceOf(ChatCryptoError)
  })

  it('niepoprawny klucz publiczny -> invalid_key', async () => {
    await expect(
      wrapRoomKey(await generateRoomKey(), 'AAAA', { room: 'r', version: 1 }),
    ).rejects.toMatchObject({
      code: 'invalid_key',
    })
  })
})

describe('chatCrypto: tożsamość i odzysk frazą', () => {
  it('toNonExtractable: klucza prywatnego nie da się wyeksportować, ale nadal rozpakowuje', async () => {
    const bob = await generateIdentity()
    const locked = await toNonExtractable(bob.privateKey)
    await expect(crypto.subtle.exportKey('pkcs8', locked)).rejects.toBeDefined()
    const wrapped = await wrapRoomKey(await generateRoomKey(), bob.publicKey, { room: 'r', version: 1 })
    await expect(unwrapRoomKey(wrapped, locked, { room: 'r', version: 1 })).resolves.toBeDefined()
  })

  it('blob odzysku: restoreIdentity(createRecoveryBlob(k, fraza), fraza) odtwarza ten sam klucz', async () => {
    const bob = await generateIdentity()
    const phrase = generatePassphrase()
    const blob = await createRecoveryBlob(bob.privateKey, phrase)
    const restored = await restoreIdentity(blob, phrase)
    const roomKey = await generateRoomKey()
    const wrapped = await wrapRoomKey(roomKey, bob.publicKey, { room: 'r', version: 1 })
    const again = await unwrapRoomKey(wrapped, restored, { room: 'r', version: 1 })
    const enc = await encryptMessage(roomKey, 'po odzysku', ctx)
    expect(await decryptMessage(again, enc, ctx)).toBe('po odzysku')
  })

  it('kod odzyskiwania przepisany z kartki (bez myślników, małe litery, spacje) odtwarza klucz', async () => {
    const bob = await generateIdentity()
    const phrase = generatePassphrase()
    const blob = await createRecoveryBlob(bob.privateKey, phrase)
    const typed = phrase.replace(/-/g, ' ').toLowerCase()
    await expect(restoreIdentity(blob, typed)).resolves.toBeDefined()
    await expect(restoreIdentity(blob, phrase.replace(/-/g, ''))).resolves.toBeDefined()
  })

  it('zła fraza -> ChatCryptoError(bad_passphrase); blob nie zawiera klucza w jawnej postaci', async () => {
    const bob = await generateIdentity()
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', bob.privateKey))
    const blob = await createRecoveryBlob(bob.privateKey, 'AAAAA-BBBBB-CCCCC-DDDDD')
    expect(Buffer.from(blob).includes(pkcs8.subarray(30, 60).toString('base64'))).toBe(false)
    await expect(restoreIdentity(blob, 'ZZZZZ-BBBBB-CCCCC-DDDDD')).rejects.toMatchObject({
      code: 'bad_passphrase',
    })
  })

  it('generatePassphrase: format XXXXX-XXXXX-XXXXX-XXXXX, bez niejednoznacznych znaków, unikalne', () => {
    const set = new Set(Array.from({ length: 50 }, () => generatePassphrase()))
    expect(set.size).toBe(50)
    for (const p of set) expect(p).toMatch(/^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/)
  })
})

describe('chatCrypto: odzysk passkey (PRF -> HKDF-SHA256 -> AES-GCM)', () => {
  const prfSecret = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(32))

  it('restoreIdentityFromPrf(createPrfRecoveryBlob(k, prf, user), prf, user) odtwarza klucz', async () => {
    const bob = await generateIdentity()
    const secret = prfSecret()
    const blob = await createPrfRecoveryBlob(bob.privateKey, secret, 'bob')
    expect(blob).not.toContain('"kdf":"PBKDF2-SHA256"')
    const restored = await restoreIdentityFromPrf(blob, secret, 'bob')
    const roomKey = await generateRoomKey()
    const wrapped = await wrapRoomKey(roomKey, bob.publicKey, { room: 'r', version: 1 })
    const again = await unwrapRoomKey(wrapped, restored, { room: 'r', version: 1 })
    const enc = await encryptMessage(roomKey, 'po passkey', ctx)
    expect(await decryptMessage(again, enc, ctx)).toBe('po passkey')
  })

  it('odtworzony klucz jest nieeksportowalny', async () => {
    const bob = await generateIdentity()
    const secret = prfSecret()
    const restored = await restoreIdentityFromPrf(
      await createPrfRecoveryBlob(bob.privateKey, secret, 'bob'),
      secret,
      'bob',
    )
    await expect(crypto.subtle.exportKey('pkcs8', restored)).rejects.toBeDefined()
  })

  it.each([
    ['inny sekret PRF', 'wrong-secret'],
    ['inny użytkownik (info/AAD)', 'wrong-user'],
  ] as const)('%s -> ChatCryptoError(bad_passphrase)', async (_name, mode) => {
    const bob = await generateIdentity()
    const secret = prfSecret()
    const blob = await createPrfRecoveryBlob(bob.privateKey, secret, 'bob')
    const otherSecret = mode === 'wrong-secret' ? prfSecret() : secret
    const otherUser = mode === 'wrong-user' ? 'alice' : 'bob'
    await expect(restoreIdentityFromPrf(blob, otherSecret, otherUser)).rejects.toMatchObject({
      name: 'ChatCryptoError',
      code: 'bad_passphrase',
    })
  })

  it('zmieniony szyfrogram jest odrzucony przez GCM -> bad_passphrase', async () => {
    const bob = await generateIdentity()
    const secret = prfSecret()
    const parsed = JSON.parse(await createPrfRecoveryBlob(bob.privateKey, secret, 'bob'))
    const ct = Buffer.from(parsed.ct, 'base64')
    ct[0] = ct[0]! ^ 1
    await expect(
      restoreIdentityFromPrf(JSON.stringify({ ...parsed, ct: ct.toString('base64') }), secret, 'bob'),
    ).rejects.toMatchObject({ code: 'bad_passphrase' })
  })

  it.each([
    ['nie-JSON', '{uszkodzony'],
    ['zły kdf', JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', salt: 'AA', iv: 'AA', ct: 'AA' })],
    [
      'zła długość soli',
      JSON.stringify({
        v: 1,
        kdf: 'HKDF-SHA256',
        salt: b64(new Uint8Array(8)),
        iv: b64(new Uint8Array(12)),
        ct: 'AA',
      }),
    ],
  ])('nieobsługiwany format (%s) -> unsupported', async (_name, blob) => {
    await expect(restoreIdentityFromPrf(blob, prfSecret(), 'bob')).rejects.toMatchObject({
      code: 'unsupported',
    })
  })
})

describe('chatCrypto: parowanie QR (ECIES P-256 + HKDF + AES-GCM)', () => {
  const pairCtx = { pairingId: 'pair-1', userId: 'bob' }
  const payload = JSON.stringify({ recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD', publicKey: 'x' })

  it('unwrapPairingPayload(wrapPairingPayload(p)) == p', async () => {
    const bob = await generateIdentity()
    const wrapped = await wrapPairingPayload(payload, bob.publicKey, pairCtx)
    expect(wrapped).not.toContain('AAAAA-BBBBB')
    expect(await unwrapPairingPayload(wrapped, bob.privateKey, pairCtx)).toBe(payload)
  })

  it('opakowanie jest losowe (efemeryczny klucz) i nie zawiera jawnego payloadu', async () => {
    const bob = await generateIdentity()
    const a = await wrapPairingPayload(payload, bob.publicKey, pairCtx)
    const b = await wrapPairingPayload(payload, bob.publicKey, pairCtx)
    expect(a).not.toBe(b)
    expect(Buffer.from(a, 'base64').includes(Buffer.from(payload))).toBe(false)
  })

  it.each([
    ['inny pairingId', { pairingId: 'pair-2', userId: 'bob' }],
    ['inny userId', { pairingId: 'pair-1', userId: 'alice' }],
  ])('kontekst jest wiązany z szyfrogramem: %s', async (_name, other) => {
    const bob = await generateIdentity()
    const wrapped = await wrapPairingPayload(payload, bob.publicKey, pairCtx)
    await expect(unwrapPairingPayload(wrapped, bob.privateKey, other)).rejects.toMatchObject({
      code: 'unwrap_failed',
    })
  })

  it('cudzy klucz prywatny nie odszyfruje payloadu', async () => {
    const bob = await generateIdentity()
    const eve = await generateIdentity()
    const wrapped = await wrapPairingPayload(payload, bob.publicKey, pairCtx)
    await expect(unwrapPairingPayload(wrapped, eve.privateKey, pairCtx)).rejects.toBeInstanceOf(
      ChatCryptoError,
    )
  })

  it('zmieniony szyfrogram -> unwrap_failed', async () => {
    const bob = await generateIdentity()
    const raw = Buffer.from(await wrapPairingPayload(payload, bob.publicKey, pairCtx), 'base64')
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 1
    await expect(unwrapPairingPayload(raw.toString('base64'), bob.privateKey, pairCtx)).rejects.toMatchObject(
      { code: 'unwrap_failed' },
    )
  })

  it('niepoprawny klucz publiczny odbiorcy -> invalid_key', async () => {
    await expect(wrapPairingPayload(payload, 'AAAA', pairCtx)).rejects.toMatchObject({
      code: 'invalid_key',
    })
  })
})

/** Szyfruje dowolny JSON jak klient (Node OpenSSL) — do kopert spreparowanych przez złośliwego członka. */
const sealJson = async (value: unknown) => {
  const raw = randomBytes(32)
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', raw, iv)
  c.setAAD(Buffer.from(`ordynariat-chat-msg-v1|${ctx.room}|${ctx.version}|${ctx.author}`))
  const ct = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final(), c.getAuthTag()])
  return { key, payload: { ciphertext: ct.toString('base64'), iv: b64(iv) } }
}

describe('chatCrypto: koperta z kluczami plików (ADR-0062)', () => {
  const file = {
    id: 'file0',
    name: 'Plan dnia.pdf',
    type: 'application/pdf',
    size: 1234,
    key: b64(randomBytes(32)),
    nonce: b64(randomBytes(8)),
    thumb: { id: 'thumb0', nonce: b64(randomBytes(8)), type: 'image/webp' },
  }

  it('przenosi podpis i metadane plików w szyfrogramie', async () => {
    const key = await generateRoomKey()
    const enc = await encryptMessage(key, 'podpis', ctx, [file])
    expect(enc.ciphertext).not.toContain('Plan dnia')
    expect(await decryptMessageContent(key, enc, ctx)).toEqual({ text: 'podpis', files: [file] })
    expect(await decryptMessage(key, enc, ctx)).toBe('podpis')
  })

  it('wiadomość bez plików (format ADR-0060) daje pustą listę', async () => {
    const key = await generateRoomKey()
    expect(await decryptMessageContent(key, await encryptMessage(key, 'hej', ctx), ctx)).toEqual({
      text: 'hej',
      files: [],
    })
  })

  it('nazwa pliku bez znaków sterujących kierunkiem tekstu (podszywanie rozszerzenia)', async () => {
    const { key, payload } = await sealJson({ v: 1, t: '', f: [{ ...file, name: 'zdjecie\u202Efdp.exe' }] })
    const content = await decryptMessageContent(key, payload, ctx)
    expect(content.files[0]?.name).toBe('zdjeciefdp.exe')
  })

  it.each([
    ['klucz nie base64 32 B', { ...file, key: 'x' }],
    ['identyfikator spoza file/thumb + liczba', { ...file, id: '../etc' }],
    ['ujemny rozmiar', { ...file, size: -1 }],
    ['brak nonce', { ...file, nonce: undefined }],
    ['typ nie jest typem MIME', { ...file, type: 'text/html; charset=utf-8' }],
    ['rozmiar ponad limit 200 MB', { ...file, size: 200 * 1024 * 1024 + 1 }],
  ])('odrzuca kopertę z błędnym wpisem pliku: %s', async (_name, bad) => {
    const { key, payload } = await sealJson({ v: 1, t: 'x', f: [bad] })
    await expect(decryptMessageContent(key, payload, ctx)).rejects.toBeInstanceOf(ChatCryptoError)
  })
})

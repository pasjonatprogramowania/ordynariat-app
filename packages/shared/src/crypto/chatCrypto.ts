/**
 * Kryptografia czatu end-to-end (ADR-0060). Wyłącznie WebCrypto (`crypto.subtle`),
 * zero zależności i zero własnych prymitywów. Czysta logika — bez Vue i sieci.
 *
 * Format: AES-256-GCM dla wiadomości (AAD = pokój|wersja|autor), ECIES
 * (ECDH P-256 + HKDF-SHA256 + AES-256-GCM) dla opakowania klucza pokoju,
 * PBKDF2-SHA256 + AES-256-GCM dla kopii klucza prywatnego chronionej frazą.
 */

import { z } from 'zod'
import { CHAT_MAX_ATTACHMENT_BYTES } from '../constants.js'

export type ChatCryptoErrorCode =
  'decrypt_failed' | 'unwrap_failed' | 'invalid_key' | 'bad_passphrase' | 'unsupported' | 'no_key'

export class ChatCryptoError extends Error {
  readonly code: ChatCryptoErrorCode
  constructor(code: ChatCryptoErrorCode, message: string) {
    super(message)
    this.name = 'ChatCryptoError'
    this.code = code
  }
}

export interface RoomKeyContext {
  room: string
  version: number
}
export interface MessageContext extends RoomKeyContext {
  author: string
}
export interface EncryptedPayload {
  ciphertext: string
  iv: string
}
export interface Identity {
  /** Klucz publiczny P-256, surowy (65 B), base64. */
  publicKey: string
  /** Klucz prywatny — extractable tylko do czasu zrobienia kopii i `toNonExtractable`. */
  privateKey: CryptoKey
}

export const PBKDF2_ITERATIONS = 600_000
const IV_BYTES = 12
const EC_PUB_BYTES = 65
const PASSPHRASE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const enc = new TextEncoder()
const dec = new TextDecoder()

export const toB64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export const fromB64 = (value: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(value)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n))

const messageAad = (c: MessageContext): Uint8Array<ArrayBuffer> =>
  enc.encode(`ordynariat-chat-msg-v1|${c.room}|${c.version}|${c.author}`)
const wrapInfo = (c: RoomKeyContext): Uint8Array<ArrayBuffer> =>
  enc.encode(`ordynariat-chat-wrap-v1|${c.room}|${c.version}`)

/** Klucz pokoju: AES-256-GCM, extractable (potrzebny do opakowania dla kolejnych członków). */
export const generateRoomKey = (): Promise<CryptoKey> =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])

const b64Bytes = (n: number) =>
  z.string().refine((v) => {
    try {
      return fromB64(v).length === n
    } catch {
      return false
    }
  })

/** Wpis pliku w kopercie (ADR-0062): klucz i nonce tylko w szyfrogramie wiadomości. */
const mimeType = z
  .string()
  .max(127)
  .regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i)
/** Znaki sterujące i kierunku tekstu (np. U+202E) pozwalają podszyć rozszerzenie: `zdjecie\u202Efdp.exe`. */
const CONTROL_CHARS_RE = /[\p{Cc}\p{Bidi_Control}]/gu

const encryptedFileSchema = z.object({
  id: z.string().regex(/^file\d{1,2}$/),
  name: z
    .string()
    .max(255)
    .transform((v) => v.replace(CONTROL_CHARS_RE, '')),
  type: mimeType,
  size: z.number().int().nonnegative().max(CHAT_MAX_ATTACHMENT_BYTES),
  key: b64Bytes(32),
  nonce: b64Bytes(8),
  thumb: z.object({ id: z.string().regex(/^thumb\d{1,2}$/), nonce: b64Bytes(8), type: mimeType }).optional(),
})
export type EncryptedFileMeta = z.infer<typeof encryptedFileSchema>

const envelopeSchema = z.object({
  v: z.literal(1),
  t: z.string(),
  f: z.array(encryptedFileSchema).max(10).optional(),
})

export interface MessageContent {
  text: string
  files: EncryptedFileMeta[]
}

export const encryptMessage = async (
  roomKey: CryptoKey,
  text: string,
  ctx: MessageContext,
  files: EncryptedFileMeta[] = [],
): Promise<EncryptedPayload> => {
  const iv = randomBytes(IV_BYTES)
  const plain = enc.encode(JSON.stringify(files.length ? { v: 1, t: text, f: files } : { v: 1, t: text }))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: messageAad(ctx) },
    roomKey,
    plain,
  )
  return { ciphertext: toB64(new Uint8Array(ct)), iv: toB64(iv) }
}

/** Treść i klucze plików; koperta niezgodna ze schematem (np. od złośliwego członka) = `decrypt_failed`. */
export const decryptMessageContent = async (
  roomKey: CryptoKey,
  payload: EncryptedPayload,
  ctx: MessageContext,
): Promise<MessageContent> => {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(payload.iv), additionalData: messageAad(ctx) },
      roomKey,
      fromB64(payload.ciphertext),
    )
    const parsed = envelopeSchema.parse(JSON.parse(dec.decode(plain)))
    return { text: parsed.t, files: parsed.f ?? [] }
  } catch {
    throw new ChatCryptoError('decrypt_failed', 'Nie można odszyfrować wiadomości.')
  }
}

export const decryptMessage = async (
  roomKey: CryptoKey,
  payload: EncryptedPayload,
  ctx: MessageContext,
): Promise<string> => (await decryptMessageContent(roomKey, payload, ctx)).text

export const generateIdentity = async (): Promise<Identity> => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { publicKey: toB64(raw), privateKey: pair.privateKey }
}

/** Kopia klucza prywatnego, której nie da się już wyeksportować (do IndexedDB). */
export const toNonExtractable = async (privateKey: CryptoKey): Promise<CryptoKey> => {
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey)
  return importPrivate(pkcs8)
}

const importPrivate = (pkcs8: BufferSource): Promise<CryptoKey> =>
  crypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])

const deriveAesKey = async (
  privateKey: CryptoKey,
  peerPublicRaw: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> => {
  const peer = await crypto.subtle.importKey(
    'raw',
    peerPublicRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256)
  const hkdf = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

const deriveWrapKey = async (
  privateKey: CryptoKey,
  peerPublicRaw: Uint8Array<ArrayBuffer>,
  ctx: RoomKeyContext,
  usage: 'encrypt' | 'decrypt',
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> => deriveAesKey(privateKey, peerPublicRaw, wrapInfo(ctx), salt, usage)

/** Opakowuje klucz pokoju dla odbiorcy (ECIES). Wynik: `ephPub(65) ‖ iv(12) ‖ ct`, base64. */
export const wrapRoomKey = async (
  roomKey: CryptoKey,
  recipientPublicKey: string,
  ctx: RoomKeyContext,
): Promise<string> => {
  let recipientRaw: Uint8Array<ArrayBuffer>
  try {
    recipientRaw = fromB64(recipientPublicKey)
    if (recipientRaw.length !== EC_PUB_BYTES) throw new Error('len')
  } catch {
    throw new ChatCryptoError('invalid_key', 'Niepoprawny klucz publiczny odbiorcy.')
  }
  try {
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const ephPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))
    const wrapKey = await deriveWrapKey(eph.privateKey, recipientRaw, ctx, 'encrypt', ephPub)
    const iv = randomBytes(IV_BYTES)
    const raw = await crypto.subtle.exportKey('raw', roomKey)
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: wrapInfo(ctx) }, wrapKey, raw),
    )
    const out = new Uint8Array(EC_PUB_BYTES + IV_BYTES + ct.length)
    out.set(ephPub, 0)
    out.set(iv, EC_PUB_BYTES)
    out.set(ct, EC_PUB_BYTES + IV_BYTES)
    return toB64(out)
  } catch (e) {
    if (e instanceof ChatCryptoError) throw e
    throw new ChatCryptoError('invalid_key', 'Niepoprawny klucz publiczny odbiorcy.')
  }
}

/** Rozpakowuje klucz pokoju własnym kluczem prywatnym. `extractable` tylko gdy trzeba go opakować dalej. */
export const unwrapRoomKey = async (
  wrapped: string,
  privateKey: CryptoKey,
  ctx: RoomKeyContext,
  opts: { extractable?: boolean } = {},
): Promise<CryptoKey> => {
  try {
    const all = fromB64(wrapped)
    const ephPub = all.slice(0, EC_PUB_BYTES)
    const iv = all.slice(EC_PUB_BYTES, EC_PUB_BYTES + IV_BYTES)
    const ct = all.slice(EC_PUB_BYTES + IV_BYTES)
    const wrapKey = await deriveWrapKey(privateKey, ephPub, ctx, 'decrypt', ephPub)
    const raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: wrapInfo(ctx) },
      wrapKey,
      ct,
    )
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', opts.extractable === true, [
      'encrypt',
      'decrypt',
    ])
  } catch {
    throw new ChatCryptoError('unwrap_failed', 'Nie można rozpakować klucza pokoju.')
  }
}

/**
 * Kanoniczna postać kodu: bez separatorów i bez rozróżniania wielkości liter, żeby kod przepisany
 * z kartki (bez myślników, małymi literami, ze spacjami) dawał ten sam klucz. Alfabet kodu nie ma
 * `0/O/1/I`, więc tych znaków nie da się odgadnąć i nie są mapowane.
 */
const canonicalPassphrase = (phrase: string): string => phrase.replace(/[^A-Za-z0-9]/g, '').toUpperCase()

const passphraseKey = async (
  phrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> => {
  const base = await crypto.subtle.importKey(
    'raw',
    enc.encode(canonicalPassphrase(phrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

/** Blob odzysku: klucz prywatny zaszyfrowany frazą. Bezpieczny do trzymania na serwerze. */
export const createRecoveryBlob = async (privateKey: CryptoKey, passphrase: string): Promise<string> => {
  const salt = randomBytes(16)
  const iv = randomBytes(IV_BYTES)
  const key = await passphraseKey(passphrase, salt, PBKDF2_ITERATIONS, 'encrypt')
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pkcs8))
  return JSON.stringify({
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    ct: toB64(ct),
  })
}

/** Odtwarza klucz prywatny (non-extractable) z blobu i frazy. */
export const restoreIdentity = async (blob: string, passphrase: string): Promise<CryptoKey> => {
  let parsed: { v: number; iter: number; salt: string; iv: string; ct: string }
  try {
    parsed = JSON.parse(blob)
    if (
      parsed.v !== 1 ||
      !Number.isInteger(parsed.iter) ||
      parsed.iter < 100_000 ||
      parsed.iter > 5_000_000
    ) {
      throw new Error('format')
    }
  } catch {
    throw new ChatCryptoError('unsupported', 'Nieobsługiwany format kopii klucza.')
  }
  try {
    const key = await passphraseKey(passphrase, fromB64(parsed.salt), parsed.iter, 'decrypt')
    const pkcs8 = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(parsed.iv) },
      key,
      fromB64(parsed.ct),
    )
    return await importPrivate(pkcs8)
  } catch {
    throw new ChatCryptoError('bad_passphrase', 'Niepoprawny kod odzyskiwania.')
  }
}

/** Kod odzyskiwania `XXXXX-XXXXX-XXXXX-XXXXX` (20 znaków × 5 bitów = 100 bitów entropii). */
export const generatePassphrase = (): string => {
  const bytes = randomBytes(20)
  const chars = Array.from(bytes, (b) => PASSPHRASE_ALPHABET[b & 31])
  return [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-')
}

const PRF_INFO_PREFIX = 'ordynariat-chat-prf-v1|'
const PAIR_INFO_PREFIX = 'ordynariat-chat-pair-v1|'

const hkdfKey = async (
  secret: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> => {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

/** Kopia klucza prywatnego chroniona sekretem PRF passkey (HKDF-SHA256 + AES-256-GCM). */
export const createPrfRecoveryBlob = async (
  privateKey: CryptoKey,
  prfSecret: Uint8Array,
  userId: string,
): Promise<string> => {
  const salt = randomBytes(16)
  const iv = randomBytes(IV_BYTES)
  const info = enc.encode(`${PRF_INFO_PREFIX}${userId}`)
  const key = await hkdfKey(new Uint8Array(prfSecret), salt, info, 'encrypt')
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey)
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info }, key, pkcs8),
  )
  return JSON.stringify({
    v: 1,
    kdf: 'HKDF-SHA256',
    salt: toB64(salt),
    iv: toB64(iv),
    ct: toB64(ct),
  })
}

/** Odtwarza klucz prywatny (non-extractable) z blobu passkey i sekretu PRF. */
export const restoreIdentityFromPrf = async (
  blob: string,
  prfSecret: Uint8Array,
  userId: string,
): Promise<CryptoKey> => {
  let parsed: { v: number; kdf: string; salt: string; iv: string; ct: string }
  try {
    parsed = JSON.parse(blob)
    if (parsed.v !== 1 || parsed.kdf !== 'HKDF-SHA256') throw new Error('format')
    if (
      fromB64(parsed.salt).length !== 16 ||
      fromB64(parsed.iv).length !== IV_BYTES ||
      fromB64(parsed.ct).length === 0
    ) {
      throw new Error('format')
    }
  } catch {
    throw new ChatCryptoError('unsupported', 'Nieobsługiwany format kopii klucza passkey.')
  }
  try {
    const info = enc.encode(`${PRF_INFO_PREFIX}${userId}`)
    const key = await hkdfKey(new Uint8Array(prfSecret), fromB64(parsed.salt), info, 'decrypt')
    const pkcs8 = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(parsed.iv), additionalData: info },
      key,
      fromB64(parsed.ct),
    )
    return await importPrivate(pkcs8)
  } catch {
    throw new ChatCryptoError('bad_passphrase', 'Nie można odtworzyć klucza z passkey.')
  }
}

export interface PairingContext {
  pairingId: string
  userId: string
}

const pairInfo = (ctx: PairingContext): Uint8Array<ArrayBuffer> =>
  enc.encode(`${PAIR_INFO_PREFIX}${ctx.pairingId}|${ctx.userId}`)

/** Opakowuje payload parowania QR dla odbiorcy (ECIES). Wynik: `ephPub(65) ‖ iv(12) ‖ ct`, base64. */
export const wrapPairingPayload = async (
  payload: string,
  recipientPublicKey: string,
  ctx: PairingContext,
): Promise<string> => {
  let recipientRaw: Uint8Array<ArrayBuffer>
  try {
    recipientRaw = fromB64(recipientPublicKey)
    if (recipientRaw.length !== EC_PUB_BYTES) throw new Error('len')
  } catch {
    throw new ChatCryptoError('invalid_key', 'Niepoprawny klucz publiczny odbiorcy.')
  }
  try {
    const info = pairInfo(ctx)
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])
    const ephPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))
    const key = await deriveAesKey(eph.privateKey, recipientRaw, info, ephPub, 'encrypt')
    const iv = randomBytes(IV_BYTES)
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: info },
        key,
        enc.encode(payload),
      ),
    )
    const out = new Uint8Array(EC_PUB_BYTES + IV_BYTES + ct.length)
    out.set(ephPub, 0)
    out.set(iv, EC_PUB_BYTES)
    out.set(ct, EC_PUB_BYTES + IV_BYTES)
    return toB64(out)
  } catch (e) {
    if (e instanceof ChatCryptoError) throw e
    throw new ChatCryptoError('invalid_key', 'Niepoprawny klucz publiczny odbiorcy.')
  }
}

/** Rozpakowuje payload parowania QR własnym kluczem prywatnym. */
export const unwrapPairingPayload = async (
  wrapped: string,
  privateKey: CryptoKey,
  ctx: PairingContext,
): Promise<string> => {
  try {
    const all = fromB64(wrapped)
    if (all.length <= EC_PUB_BYTES + IV_BYTES) throw new Error('len')
    const ephPub = all.slice(0, EC_PUB_BYTES)
    const iv = all.slice(EC_PUB_BYTES, EC_PUB_BYTES + IV_BYTES)
    const ct = all.slice(EC_PUB_BYTES + IV_BYTES)
    const info = pairInfo(ctx)
    const key = await deriveAesKey(privateKey, ephPub, info, ephPub, 'decrypt')
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: info },
      key,
      ct,
    )
    return dec.decode(plain)
  } catch {
    throw new ChatCryptoError('unwrap_failed', 'Nie można odszyfrować danych parowania.')
  }
}

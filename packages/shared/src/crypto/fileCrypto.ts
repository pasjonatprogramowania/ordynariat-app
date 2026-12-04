/**
 * Strumieniowe szyfrowanie załączników czatu (ADR-0062), tylko WebCrypto.
 *
 * Plik = ciąg kawałków po `FILE_CHUNK_BYTES` jawnego tekstu (ostatni krótszy; plik pusty = jeden pusty
 * kawałek). Kawałek: AES-256-GCM, nonce = `nonce(8) ‖ indeks(4, BE)`, AAD = `ordynariat-file-v1|<i>|<last>`.
 * Indeks wyklucza przestawienie kawałków, flaga ostatniego — obcięcie pliku na granicy kawałka.
 */
import { ChatCryptoError, fromB64, toB64 } from './chatCrypto.js'

export const FILE_CHUNK_BYTES = 1024 * 1024
export const FILE_TAG_BYTES = 16
const NONCE_BYTES = 8
const enc = new TextEncoder()

/** Losowy klucz pliku; `raw` (base64) trafia tylko do zaszyfrowanej koperty wiadomości. */
export const generateFileKey = async (): Promise<{ key: CryptoKey; raw: string }> => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  return { key, raw: toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key))) }
}

export const importFileKey = (raw: string): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', fromB64(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])

/** Prefiks nonce pliku (8 B, base64); każdy plik i każda miniatura ma własny. */
export const newFileNonce = (): string => toB64(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)))

const chunkParams = (nonce: string, index: number, last: boolean): AesGcmParams => {
  const iv = new Uint8Array(NONCE_BYTES + 4)
  iv.set(fromB64(nonce).subarray(0, NONCE_BYTES))
  new DataView(iv.buffer).setUint32(NONCE_BYTES, index)
  return { name: 'AES-GCM', iv, additionalData: enc.encode(`ordynariat-file-v1|${index}|${last ? 1 : 0}`) }
}

/** Składa kawałki źródła w bloki dokładnie `size` B (ostatni krótszy); puste źródło = jeden pusty blok. */
async function* rechunk(
  source: AsyncIterable<Uint8Array>,
  size: number,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  let buf = new Uint8Array(size)
  let fill = 0
  let emitted = false
  for await (const piece of source) {
    let offset = 0
    while (offset < piece.length) {
      const n = Math.min(size - fill, piece.length - offset)
      buf.set(piece.subarray(offset, offset + n), fill)
      fill += n
      offset += n
      if (fill === size) {
        yield buf
        emitted = true
        buf = new Uint8Array(size)
        fill = 0
      }
    }
  }
  if (fill > 0 || !emitted) yield buf.subarray(0, fill)
}

/** Blok z informacją, czy jest ostatni (podgląd jednego bloku do przodu). */
async function* withLast<T>(source: AsyncIterable<T>): AsyncGenerator<[T, boolean]> {
  let prev: { value: T } | null = null
  for await (const value of source) {
    if (prev) yield [prev.value, false]
    prev = { value }
  }
  if (prev) yield [prev.value, true]
}

export async function* encryptFileChunks(
  source: AsyncIterable<Uint8Array>,
  key: CryptoKey,
  nonce: string,
): AsyncGenerator<Uint8Array> {
  let index = 0
  for await (const [chunk, last] of withLast(rechunk(source, FILE_CHUNK_BYTES))) {
    yield new Uint8Array(await crypto.subtle.encrypt(chunkParams(nonce, index, last), key, chunk))
    index++
  }
}

export async function* decryptFileChunks(
  source: AsyncIterable<Uint8Array>,
  key: CryptoKey,
  nonce: string,
): AsyncGenerator<Uint8Array> {
  let index = 0
  let sawLast = false
  for await (const [chunk, last] of withLast(rechunk(source, FILE_CHUNK_BYTES + FILE_TAG_BYTES))) {
    try {
      yield new Uint8Array(await crypto.subtle.decrypt(chunkParams(nonce, index, last), key, chunk))
    } catch {
      throw new ChatCryptoError('decrypt_failed', 'Nie można odszyfrować pliku.')
    }
    sawLast = last
    index++
  }
  if (!sawLast) throw new ChatCryptoError('decrypt_failed', 'Nie można odszyfrować pliku.')
}

/**
 * Nazwa w magazynie dla `id` z koperty: PocketBase dopisuje `_<10 znaków>` (`file0_ab12cd34ef.bin`).
 * Nazwy krótsze niż 3 znaki dostają losowe znaki bez separatora, stąd `file<i>`, nie `f<i>`.
 */
export const storedFileFor = (attachments: readonly string[], id: string): string | undefined =>
  attachments.find((name) => name === `${id}.bin` || name.startsWith(`${id}_`))

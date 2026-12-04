/**
 * Strumieniowe szyfrowanie załączników czatu (ADR-0062): kawałki 1 MiB, nonce = prefiks ‖ licznik,
 * AAD z indeksem i flagą ostatniego kawałka. Testy bez DOM i bez sieci (WebCrypto z Node).
 */
import { describe, expect, it } from 'vitest'
import { ChatCryptoError } from './chatCrypto.js'
import {
  FILE_CHUNK_BYTES,
  FILE_TAG_BYTES,
  decryptFileChunks,
  encryptFileChunks,
  generateFileKey,
  importFileKey,
  newFileNonce,
  safeFileType,
  storedFileFor,
} from './fileCrypto.js'

const MARKER = 'ORDYNARIAT-PLAINTEXT-MARKER'

/** Dane testowe podane kawałkami nierównej wielkości, jak strumień z sieci albo `Blob.slice`. */
async function* pieces(data: Uint8Array, size = 7777): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < data.length; i += size) yield data.subarray(i, i + size)
}

const collect = async (src: AsyncIterable<Uint8Array>): Promise<Uint8Array> => {
  const parts: Uint8Array[] = []
  for await (const p of src) parts.push(p)
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** `toEqual` na milionach bajtów porównuje element po elemencie (sekundy); `Buffer.equals` — memcmp. */
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b))

const sample = (size: number): Uint8Array => {
  const out = new Uint8Array(size)
  const marker = new TextEncoder().encode(MARKER)
  for (let i = 0; i < size; i++) out[i] = marker[i % marker.length]!
  return out
}

const setup = async () => {
  const { key, raw } = await generateFileKey()
  return { key, raw, nonce: newFileNonce() }
}

const chunksOf = async (data: Uint8Array) => {
  const { key, nonce } = await setup()
  const chunks: Uint8Array[] = []
  for await (const c of encryptFileChunks(pieces(data), key, nonce)) chunks.push(c)
  return { key, nonce, chunks }
}

async function* from(parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  yield* parts
}

describe('encryptFileChunks / decryptFileChunks', () => {
  it.each([0, 1, FILE_CHUNK_BYTES - 1, FILE_CHUNK_BYTES, FILE_CHUNK_BYTES + 1, 2.5 * FILE_CHUNK_BYTES])(
    'odtwarza plik %i B co do bajtu',
    async (size) => {
      const data = sample(size)
      const { key, nonce } = await setup()
      const cipher = await collect(encryptFileChunks(pieces(data), key, nonce))
      const chunkCount = Math.max(1, Math.ceil(size / FILE_CHUNK_BYTES))
      expect(cipher.length).toBe(size + chunkCount * FILE_TAG_BYTES)
      expect(same(await collect(decryptFileChunks(pieces(cipher, 4096), key, nonce)), data)).toBe(true)
    },
  )

  it('szyfrogram nie zawiera znacznika z oryginału', async () => {
    const { key, nonce } = await setup()
    const cipher = await collect(encryptFileChunks(pieces(sample(3 * FILE_CHUNK_BYTES)), key, nonce))
    expect(Buffer.from(cipher).toString('latin1')).not.toContain(MARKER)
  })

  it('odtwarza klucz z postaci base64 (koperta wiadomości)', async () => {
    const { key, raw, nonce } = await setup()
    const cipher = await collect(encryptFileChunks(pieces(sample(1000)), key, nonce))
    const imported = await importFileKey(raw)
    expect(same(await collect(decryptFileChunks(pieces(cipher), imported, nonce)), sample(1000))).toBe(true)
  })

  it('odrzuca zmieniony bajt', async () => {
    const { key, nonce, chunks } = await chunksOf(sample(FILE_CHUNK_BYTES + 10))
    chunks[0]![5]! ^= 1
    await expect(collect(decryptFileChunks(from(chunks), key, nonce))).rejects.toBeInstanceOf(ChatCryptoError)
  })

  it('odrzuca plik obcięty na granicy kawałka', async () => {
    const { key, nonce, chunks } = await chunksOf(sample(2 * FILE_CHUNK_BYTES + 10))
    await expect(collect(decryptFileChunks(from(chunks.slice(0, 2)), key, nonce))).rejects.toThrow(
      ChatCryptoError,
    )
  })

  it('odrzuca przestawione kawałki', async () => {
    const { key, nonce, chunks } = await chunksOf(sample(3 * FILE_CHUNK_BYTES))
    const swapped = [chunks[1]!, chunks[0]!, chunks[2]!]
    await expect(collect(decryptFileChunks(from(swapped), key, nonce))).rejects.toThrow(ChatCryptoError)
  })

  it('odrzuca obcy klucz i obcy nonce', async () => {
    const { nonce, chunks } = await chunksOf(sample(100))
    const other = await setup()
    await expect(collect(decryptFileChunks(from(chunks), other.key, nonce))).rejects.toThrow(ChatCryptoError)
    const { key } = await chunksOf(sample(1))
    await expect(collect(decryptFileChunks(from(chunks), key, other.nonce))).rejects.toThrow(ChatCryptoError)
  })

  it('odrzuca pusty szyfrogram (brak ostatniego kawałka)', async () => {
    const { key, nonce } = await setup()
    await expect(collect(decryptFileChunks(from([]), key, nonce))).rejects.toThrow(ChatCryptoError)
  })

  // Kryterium #354: 200 MB przechodzi szyfrowanie i odszyfrowanie strumieniowe w limicie pamięci.
  it(
    '200 MB: szczyt RSS < 150 MiB ponad stan wyjściowy (pamięć nie rośnie z plikiem)',
    { timeout: 120_000 },
    async () => {
      const TOTAL = 200 * 1024 * 1024
      // Strumień nie trzyma pliku: szczyt RSS ~96 MB to śmieci przed GC; mutant trzymający całość: ~254 MB.
      const LIMIT = 150 * 1024 * 1024
      const block = sample(64 * 1024)
      async function* source(): AsyncGenerator<Uint8Array> {
        for (let sent = 0; sent < TOTAL; sent += block.length) yield block.slice()
      }
      const { key, nonce } = await setup()
      // RSS, nie heapUsed/arrayBuffers: bufory zwracane przez WebCrypto w Node nie wchodzą do `arrayBuffers`
      // (sprawdzone mutantem, który trzyma cały plik w pamięci: arrayBuffers +51 MB, RSS +230 MB).
      const used = () => process.memoryUsage().rss
      const base = used()
      let peak = 0
      let bytes = 0
      for await (const plain of decryptFileChunks(encryptFileChunks(source(), key, nonce), key, nonce)) {
        bytes += plain.length
        peak = Math.max(peak, used() - base)
      }
      expect(bytes).toBe(TOTAL)
      expect(peak).toBeLessThan(LIMIT)
    },
  )
})

describe('safeFileType', () => {
  it.each([
    ['application/pdf', 'application/pdf'],
    ['IMAGE/JPEG', 'image/jpeg'],
    ['image/webp', 'image/webp'],
    ['video/mp4', 'video/mp4'],
    ['audio/mpeg', 'audio/mpeg'],
    ['text/html', 'application/octet-stream'],
    ['image/svg+xml', 'application/octet-stream'],
    ['application/xhtml+xml', 'application/octet-stream'],
    ['text/plain', 'application/octet-stream'],
    ['', 'application/octet-stream'],
  ])(
    '%s → %s (typ z koperty innego członka nie może dać dokumentu w originie aplikacji)',
    (input, expected) => {
      expect(safeFileType(input)).toBe(expected)
    },
  )
})

describe('storedFileFor', () => {
  it('mapuje id koperty na nazwę nadaną przez PocketBase (sufiks losowy)', () => {
    const stored = ['thumb0_k3j2h1x9q0.bin', 'file0_ab12cd34ef.bin', 'file10_zz12345678.bin', 'file1.bin']
    expect(storedFileFor(stored, 'file0')).toBe('file0_ab12cd34ef.bin')
    expect(storedFileFor(stored, 'thumb0')).toBe('thumb0_k3j2h1x9q0.bin')
    expect(storedFileFor(stored, 'file1')).toBe('file1.bin')
    expect(storedFileFor(stored, 'file2')).toBeUndefined()
  })
})

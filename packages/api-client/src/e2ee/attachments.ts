/**
 * Załączniki czatu E2E (ADR-0062): plik → szyfrogram `file<i>.bin` (+ miniatura `thumb<i>.bin`) i wpis koperty;
 * szyfrogram (Blob albo strumień z `fetch`) → Blob o oryginalnym typie. Kawałki po 1 MiB, bez całego
 * pliku w pamięci przy szyfrowaniu.
 */
import {
  FILE_CHUNK_BYTES,
  decryptFileChunks,
  encryptFileChunks,
  generateFileKey,
  importFileKey,
  newFileNonce,
  type EncryptedFileMeta,
} from '@ordynariat/shared'

const STORED_TYPE = 'application/octet-stream'

async function* blobChunks(blob: Blob): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < blob.size; offset += FILE_CHUNK_BYTES) {
    yield new Uint8Array(await blob.slice(offset, offset + FILE_CHUNK_BYTES).arrayBuffer())
  }
}

/** Czytnik strumienia zamiast `for await`: Safari nie ma asynchronicznej iteracji `ReadableStream`. */
async function* streamChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    reader.releaseLock()
  }
}

const sealBlob = async (source: Blob, key: CryptoKey, nonce: string): Promise<Blob> => {
  const parts: BlobPart[] = []
  for await (const chunk of encryptFileChunks(blobChunks(source), key, nonce)) parts.push(chunk as BlobPart)
  return new Blob(parts, { type: STORED_TYPE })
}

export interface EncryptedAttachment {
  meta: EncryptedFileMeta
  blobs: Array<{ name: string; blob: Blob }>
}

export async function encryptAttachment(
  file: Blob,
  opts: { index: number; name: string; thumb?: Blob },
): Promise<EncryptedAttachment> {
  const { key, raw } = await generateFileKey()
  const nonce = newFileNonce()
  const blobs = [{ name: `file${opts.index}.bin`, blob: await sealBlob(file, key, nonce) }]
  const meta: EncryptedFileMeta = {
    id: `file${opts.index}`,
    name: opts.name,
    type: file.type || STORED_TYPE,
    size: file.size,
    key: raw,
    nonce,
  }
  if (opts.thumb) {
    const thumbNonce = newFileNonce()
    blobs.push({ name: `thumb${opts.index}.bin`, blob: await sealBlob(opts.thumb, key, thumbNonce) })
    meta.thumb = { id: `thumb${opts.index}`, nonce: thumbNonce, type: opts.thumb.type || STORED_TYPE }
  }
  return { meta, blobs }
}

export async function decryptAttachment(
  source: Blob | ReadableStream<Uint8Array>,
  meta: EncryptedFileMeta,
  which: 'file' | 'thumb' = 'file',
): Promise<Blob> {
  const nonce = which === 'thumb' ? meta.thumb?.nonce : meta.nonce
  const type = which === 'thumb' ? meta.thumb?.type : meta.type
  if (!nonce) throw new Error('Brak miniatury w kopercie.')
  const key = await importFileKey(meta.key)
  const chunks = source instanceof Blob ? blobChunks(source) : streamChunks(source)
  const parts: BlobPart[] = []
  for await (const plain of decryptFileChunks(chunks, key, nonce)) parts.push(plain as BlobPart)
  return new Blob(parts, { type })
}

/**
 * Nazwa w magazynie dla `id` z koperty: PocketBase dopisuje `_<10 znaków>` (`file0_ab12cd34ef.bin`).
 * Nazwy krótsze niż 3 znaki dostają losowe znaki bez separatora, stąd `file<i>`, nie `f<i>`.
 */
export const storedFileFor = (attachments: readonly string[], id: string): string | undefined =>
  attachments.find((name) => name === `${id}.bin` || name.startsWith(`${id}_`))

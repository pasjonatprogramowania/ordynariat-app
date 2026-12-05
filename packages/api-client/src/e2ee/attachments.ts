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
  safeFileType,
  type EncryptedFileMeta,
} from '@ordynariat/shared'

const STORED_TYPE = 'application/octet-stream'
const MIME_RE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i

/** Typ do koperty: bez parametrów (`; charset=…`), inaczej odbiorcy odrzucą całą wiadomość (schemat zod). */
const envelopeType = (type: string): string => {
  const bare = type.split(';')[0]!.trim()
  return MIME_RE.test(bare) ? bare : STORED_TYPE
}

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
    type: envelopeType(file.type),
    size: file.size,
    key: raw,
    nonce,
  }
  if (opts.thumb) {
    const thumbNonce = newFileNonce()
    blobs.push({ name: `thumb${opts.index}.bin`, blob: await sealBlob(opts.thumb, key, thumbNonce) })
    meta.thumb = { id: `thumb${opts.index}`, nonce: thumbNonce, type: envelopeType(opts.thumb.type) }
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
  // Typ z koperty pisze inny członek pokoju: tylko bezpieczne typy (ADR-0062), reszta jako octet-stream.
  return new Blob(parts, { type: safeFileType(type ?? '') })
}
const MAX_UPLOADS = 10

/**
 * Pliki wiadomości → wpisy koperty i pliki do wysłania. Miniatury (np. `toWebpFile(f, 320)`) dokładamy,
 * dopóki mieszczą się w limicie 10 plików na wiadomość; oryginały mają pierwszeństwo.
 */
export async function sealAttachments(
  files: readonly File[],
  makeThumb?: (file: File) => Promise<Blob | undefined>,
): Promise<{ files: EncryptedFileMeta[]; uploads: File[] }> {
  if (files.length > MAX_UPLOADS) throw new Error('Zbyt wiele załączników.')
  let thumbSlots = MAX_UPLOADS - files.length
  const metas: EncryptedFileMeta[] = []
  const uploads: File[] = []
  for (const [index, file] of files.entries()) {
    const thumb = thumbSlots > 0 && makeThumb ? await makeThumb(file) : undefined
    if (thumb) thumbSlots--
    const { meta, blobs } = await encryptAttachment(file, { index, name: file.name, thumb })
    metas.push(meta)
    for (const b of blobs) uploads.push(new File([b.blob], b.name, { type: STORED_TYPE }))
  }
  // Kolejność: oryginały, potem miniatury (mapowanie i tak idzie po nazwie, nie po pozycji).
  uploads.sort((a, b) => Number(a.name.startsWith('thumb')) - Number(b.name.startsWith('thumb')))
  return { files: metas, uploads }
}

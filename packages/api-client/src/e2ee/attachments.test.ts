/**
 * Załączniki E2E (ADR-0062): Blob ↔ szyfrogram `.bin` + metadane koperty. Bez sieci (Blob z Node).
 */
import { describe, expect, it } from 'vitest'
import { ChatCryptoError, FILE_CHUNK_BYTES } from '@ordynariat/shared'
import { decryptAttachment, encryptAttachment, storedFileFor } from './attachments.js'

const MARKER = 'ORDYNARIAT-ATTACHMENT-MARKER'
const textOf = async (b: Blob): Promise<string> => new TextDecoder().decode(await b.arrayBuffer())

describe('encryptAttachment / decryptAttachment', () => {
  it('szyfruje plik i miniaturę do nazw bez treści, odtwarza oryginał z koperty', async () => {
    const original = new Blob([MARKER.repeat(60_000)], { type: 'image/png' }) // > 1 MiB, kilka kawałków
    const thumb = new Blob([`${MARKER}-thumb`], { type: 'image/webp' })
    const { meta, blobs } = await encryptAttachment(original, {
      index: 0,
      name: 'Zdjęcie grupy.png',
      thumb,
    })

    expect(blobs.map((b) => b.name)).toEqual(['file0.bin', 'thumb0.bin'])
    for (const b of blobs) {
      expect(b.blob.type).toBe('application/octet-stream')
      expect(await textOf(b.blob)).not.toContain(MARKER)
    }
    expect(meta).toMatchObject({
      id: 'file0',
      name: 'Zdjęcie grupy.png',
      type: 'image/png',
      size: original.size,
      thumb: { id: 'thumb0', type: 'image/webp' },
    })
    expect(original.size).toBeGreaterThan(FILE_CHUNK_BYTES)

    const restored = await decryptAttachment(blobs[0]!.blob, meta)
    expect(restored.type).toBe('image/png')
    expect(await textOf(restored)).toBe(MARKER.repeat(60_000))
    expect(await textOf(await decryptAttachment(blobs[1]!.blob, meta, 'thumb'))).toBe(`${MARKER}-thumb`)
  })

  it('odszyfrowuje także ze strumienia (odpowiedź fetch)', async () => {
    const { meta, blobs } = await encryptAttachment(new Blob(['abc'], { type: 'text/plain' }), {
      index: 3,
      name: 'a.txt',
    })
    expect(meta.id).toBe('file3')
    expect(meta.thumb).toBeUndefined()
    const restored = await decryptAttachment(blobs[0]!.blob.stream(), meta)
    expect(await textOf(restored)).toBe('abc')
  })

  it('miniatura nie odszyfruje się jako plik (inny nonce) i odwrotnie', async () => {
    const { meta, blobs } = await encryptAttachment(new Blob(['x']), {
      index: 0,
      name: 'x',
      thumb: new Blob(['y']),
    })
    await expect(decryptAttachment(blobs[1]!.blob, meta)).rejects.toBeInstanceOf(ChatCryptoError)
    await expect(decryptAttachment(blobs[0]!.blob, meta, 'thumb')).rejects.toBeInstanceOf(ChatCryptoError)
  })

  it('pusty typ pliku → application/octet-stream w kopercie', async () => {
    const { meta } = await encryptAttachment(new Blob(['x']), { index: 0, name: 'x' })
    expect(meta.type).toBe('application/octet-stream')
  })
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

/**
 * Załączniki E2E (ADR-0062): Blob ↔ szyfrogram `.bin` + metadane koperty. Bez sieci (Blob z Node).
 */
import { describe, expect, it } from 'vitest'
import { ChatCryptoError, FILE_CHUNK_BYTES } from '@ordynariat/shared'
import { decryptAttachment, encryptAttachment, sealAttachments } from './attachments.js'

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

  it('typ Blob po odszyfrowaniu z listy bezpiecznych: text/html z koperty → octet-stream', async () => {
    const { meta, blobs } = await encryptAttachment(new Blob(['<script>x</script>'], { type: 'text/html' }), {
      index: 0,
      name: 'plan.pdf',
    })
    const restored = await decryptAttachment(blobs[0]!.blob, meta)
    expect(restored.type).toBe('application/octet-stream')
  })

  it('typ pliku, który nie jest typem MIME, nie psuje koperty u odbiorców', async () => {
    const { meta } = await encryptAttachment(new Blob(['x'], { type: 'text/plain; charset=utf-8' }), {
      index: 0,
      name: 'x.txt',
    })
    expect(meta.type).toMatch(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i)
  })

  it('pusty typ pliku → application/octet-stream w kopercie', async () => {
    const { meta } = await encryptAttachment(new Blob(['x']), { index: 0, name: 'x' })
    expect(meta.type).toBe('application/octet-stream')
  })
})

describe('sealAttachments', () => {
  const img = (n: number) => new File([`img-${n}`], `foto${n}.jpg`, { type: 'image/jpeg' })
  const thumbOf = async (f: File) =>
    f.type.startsWith('image/') ? new Blob([`t-${f.name}`], { type: 'image/webp' }) : undefined

  it('pliki do wysłania mają tylko nazwy .bin i typ octet-stream; koperta ma nazwy i klucze', async () => {
    const pdf = new File([MARKER], 'Plan dnia.pdf', { type: 'application/pdf' })
    const { files, uploads } = await sealAttachments([pdf, img(1)], thumbOf)
    expect(uploads.map((u) => u.name)).toEqual(['file0.bin', 'file1.bin', 'thumb1.bin'])
    for (const u of uploads) {
      expect(u.type).toBe('application/octet-stream')
      expect(await textOf(u)).not.toContain(MARKER)
    }
    expect(files.map((f) => [f.id, f.name, f.thumb?.id])).toEqual([
      ['file0', 'Plan dnia.pdf', undefined],
      ['file1', 'foto1.jpg', 'thumb1'],
    ])
  })

  it('miniatury tylko do limitu 10 plików w wiadomości (oryginały mają pierwszeństwo)', async () => {
    const { files, uploads } = await sealAttachments(
      Array.from({ length: 8 }, (_, i) => img(i)),
      thumbOf,
    )
    expect(uploads).toHaveLength(10)
    expect(files.filter((f) => f.thumb)).toHaveLength(2)
  })

  it('odrzuca więcej niż 10 plików', async () => {
    await expect(sealAttachments(Array.from({ length: 11 }, (_, i) => img(i)))).rejects.toThrow()
  })
})

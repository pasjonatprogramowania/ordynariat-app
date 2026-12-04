/**
 * Odszyfrowanie załączników czatu do `objectURL` (ADR-0062): pobranie szyfrogramu przez `fileUrl`,
 * miniatura najpierw, duże pliki dopiero na żądanie, zwolnienie URL-i przy `dispose`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptAttachment, encryptAttachment } from '@ordynariat/api-client'
import type { ChatMessage, EncryptedFileMeta } from '@ordynariat/shared'
import { AUTO_DECRYPT_MAX_BYTES, createChatFileDecryptor } from './useChatFileDecryptor.js'

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
}

const message = (files: EncryptedFileMeta[], attachments: string[]): ChatMessage => ({
  id: 'm1',
  room: 'r1',
  author: 'a',
  authorName: 'A',
  body: '',
  type: 'file',
  attachments,
  encryptedFiles: files,
  linkUrls: [],
  dmParticipants: [],
  mentions: [],
  pilgrimage: 'p',
})

let created: string[]
let revoked: string[]

beforeEach(() => {
  created = []
  revoked = []
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++n}`
    created.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revoked.push(url)
  })
})
afterEach(() => vi.restoreAllMocks())

const setup = async (file: Blob, opts: { name: string; thumb?: Blob }) => {
  const { meta, blobs } = await encryptAttachment(file, { index: 0, ...opts })
  const stored = blobs.map((b) => `${b.name.replace('.bin', '')}_abcdefghij.bin`)
  const byName = new Map(stored.map((name, i) => [name, blobs[i]!.blob]))
  const fetchImpl = vi.fn(async (url: string) => {
    const name = url.split('/').at(-1)!
    const blob = byName.get(name)
    return blob ? new Response(blob) : new Response('brak', { status: 404 })
  })
  const decryptor = createChatFileDecryptor({
    fileUrl: (_m, filename) => `https://api.example.org/files/m1/${filename}`,
    decrypt: decryptAttachment,
    fetchImpl,
  })
  return { meta, msg: message([meta], stored), fetchImpl, decryptor }
}

describe('createChatFileDecryptor', () => {
  it('zdjęcie: najpierw miniatura, potem pełny plik; pobiera szyfrogram po nazwie z magazynu', async () => {
    const { meta, msg, fetchImpl, decryptor } = await setup(new Blob(['IMG'], { type: 'image/png' }), {
      name: 'foto.png',
      thumb: new Blob(['TH'], { type: 'image/webp' }),
    })
    expect(decryptor.url(msg, meta)).toBe('')
    await flush()
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      'https://api.example.org/files/m1/thumb0_abcdefghij.bin',
      'https://api.example.org/files/m1/file0_abcdefghij.bin',
    ])
    expect(decryptor.state(msg, meta)).toBe('ready')
    expect(decryptor.url(msg, meta)).toBe(created.at(-1))
    expect(decryptor.thumbUrl(msg, meta)).toBe(created[0])
  })

  it('odszyfrowany Blob ma oryginalną treść i typ z koperty', async () => {
    let captured: Blob | undefined
    ;(URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mockImplementation((b: Blob) => {
      captured = b
      return 'blob:test/x'
    })
    const { meta, msg, decryptor } = await setup(new Blob(['%PDF-plan'], { type: 'application/pdf' }), {
      name: 'plan.pdf',
    })
    decryptor.url(msg, meta)
    await flush()
    expect(captured?.type).toBe('application/pdf')
    expect(await captured!.text()).toBe('%PDF-plan')
  })

  it('duży plik (nie zdjęcie) czeka na żądanie użytkownika', async () => {
    const { meta, msg, fetchImpl, decryptor } = await setup(new Blob(['V'], { type: 'video/mp4' }), {
      name: 'film.mp4',
    })
    const big = { ...meta, size: AUTO_DECRYPT_MAX_BYTES + 1 }
    expect(decryptor.url(msg, big)).toBe('')
    await flush()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(decryptor.state(msg, big)).toBe('idle')
    decryptor.request(msg, big)
    await flush()
    expect(decryptor.state(msg, big)).toBe('ready')
  })

  it('błąd pobrania lub odszyfrowania → stan error, bez wyjątku w renderze', async () => {
    const { meta, msg, decryptor } = await setup(new Blob(['x']), { name: 'x.txt' })
    const broken = message([meta], ['file0_zzzzzzzzzz.bin'])
    expect(decryptor.url(broken, meta)).toBe('')
    await flush()
    expect(decryptor.state(broken, meta)).toBe('error')
    expect(msg.id).toBe('m1')
  })

  it('beforeFetch (świeży token plików) przed każdym pobraniem, adres liczony po nim', async () => {
    let token = 'old'
    const { meta, blobs } = await encryptAttachment(new Blob(['x'], { type: 'text/plain' }), {
      index: 0,
      name: 'a.txt',
    })
    const fetchImpl = vi.fn(async (_url: string) => new Response(blobs[0]!.blob))
    const decryptor = createChatFileDecryptor({
      fileUrl: (_m, filename) => `https://api.example.org/files/m1/${filename}?token=${token}`,
      decrypt: decryptAttachment,
      fetchImpl,
      beforeFetch: async () => {
        token = 'fresh'
      },
    })
    decryptor.url(message([meta], ['file0_abcdefghij.bin']), meta)
    await flush()
    expect(fetchImpl.mock.calls[0]?.[0]).toContain('token=fresh')
  })

  it('dispose zwalnia wszystkie objectURL', async () => {
    const { meta, msg, decryptor } = await setup(new Blob(['IMG'], { type: 'image/png' }), {
      name: 'foto.png',
      thumb: new Blob(['TH'], { type: 'image/webp' }),
    })
    decryptor.url(msg, meta)
    await flush()
    decryptor.dispose()
    expect([...revoked].sort()).toEqual([...created].sort())
  })
})
